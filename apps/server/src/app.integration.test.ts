import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { deflateSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import { createSecretCipher } from "@secho/core";
import {
  attributeCatalogSchema,
  characterCardExportFileSchema,
  characterCardImportResultSchema,
  characterListSchema,
  characterPresetListSchema,
  characterSchema,
  conversationListSchema,
  conversationSchema,
  createChatStreamParser,
  evalNextCaseSchema,
  evalRunDetailSchema,
  evalRunListSchema,
  evalSubmitRatingResultSchema,
  evalSummarySchema,
  llmSettingsSchema,
  llmSettingsTestResultSchema,
  memoryListSchema,
  memorySchema,
  messageBranchesSchema,
  messageListSchema,
  personaEditResultSchema,
  previewPersonaResultSchema,
  promptSnapshotDetailSchema,
  type ChatStreamEvent,
  type MessageDto,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { buildApp } from "./app.ts";
import { createAppContext, type AppContext } from "./context.ts";
import { banamiPreset } from "./presets/banami.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  BETTER_AUTH_SECRET: "integration-secret-0123456789abcdef0123",
  BETTER_AUTH_URL: "http://127.0.0.1:3000",
  WEB_ORIGINS: "http://127.0.0.1:3000,http://localhost:5173",
  LLM_PROVIDER: "fake",
  LLM_ALLOW_PRIVATE_BASE_URLS: "true",
  LOG_LEVEL: "silent",
});

let app: FastifyInstance;
let context: AppContext;
let baseUrl: string;

beforeAll(async () => {
  context = createAppContext(config);
  app = await buildApp({ config, context });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("无法获取测试服务端口");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app.close();
  await context.close();
});

beforeEach(async () => {
  await context.database.pool.query("truncate users cascade");
});

async function signUp(email: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "测试用户", email, password: "password12345" }),
  });
  expect(response.status).toBe(200);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(cookie.length).toBeGreaterThan(0);
  return cookie;
}

async function json<T>(response: Response, schema: { parse: (value: unknown) => T }): Promise<T> {
  expect(response.status).toBeLessThan(300);
  return schema.parse(await response.json());
}

async function createCharacter(
  cookie: string,
  attributeWeights: Record<string, { weight: number; locked: boolean }> = {},
): Promise<{ id: string }> {
  const response = await fetch(`${baseUrl}/api/characters`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      name: "小满",
      core: { description: "安静的女仆，记得用户说过的话。" },
      attributeWeights,
    }),
  });
  expect(response.status).toBe(201);
  return characterSchema.parse(await response.json());
}

async function createConversation(cookie: string, characterId: string) {
  return createConversationWithMode(cookie, characterId, "companion");
}

async function createConversationWithMode(
  cookie: string,
  characterId: string,
  mode: "companion" | "work",
) {
  const response = await fetch(`${baseUrl}/api/conversations`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ characterId, mode }),
  });
  expect(response.status).toBe(201);
  return conversationSchema.parse(await response.json());
}

function parseStream(body: string): ChatStreamEvent[] {
  return createChatStreamParser()(body);
}

async function completeChatRequest(
  path: string,
  cookie: string,
  payload: unknown,
): Promise<{
  status: number;
  contentType: string | null;
  reply: MessageDto | null;
  body: unknown;
}> {
  const incoming = path.endsWith("/messages");
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(
      incoming
        ? { ...(payload as Record<string, unknown>), clientMessageId: randomUUID() }
        : payload,
    ),
  });
  const contentType = response.headers.get("content-type");
  if (!incoming) {
    const events = parseStream(await response.text());
    const done = events.find((event) => event.type === "message.done");
    return {
      status: response.status,
      contentType,
      reply: done?.type === "message.done" ? done.message : null,
      body: events,
    };
  }
  const body: unknown = await response.json();
  if (response.status !== 202) return { status: response.status, contentType, reply: null, body };
  const conversationId = path.split("/")[3]!;
  await context.database.pool.query(
    "update chat_turns set due_at=now() - interval '1 second' where conversation_id=$1",
    [conversationId],
  );
  await context.services.chat.processPending();
  const history = await fetch(`${baseUrl}${path}`, { headers: { cookie } });
  const messages = messageListSchema.parse(await history.json());
  const reply = messages.at(-1);
  return {
    status: response.status,
    contentType,
    reply: reply?.senderType === "character" ? reply : null,
    body,
  };
}

describe("auth and health", () => {
  it("rejects anonymous business requests", async () => {
    const response = await fetch(`${baseUrl}/api/characters`);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "unauthorized" });
  });

  it("exposes health and readiness", async () => {
    expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
    expect((await fetch(`${baseUrl}/ready`)).status).toBe(200);
  });

  it("signs up and authenticates with the session cookie", async () => {
    const cookie = await signUp("owner@example.com");
    const response = await fetch(`${baseUrl}/api/characters`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it("rejects invalid request bodies", async () => {
    const cookie = await signUp("invalid@example.com");
    const response = await fetch(`${baseUrl}/api/characters`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "", core: {} }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "bad_request" });
  });
});

describe("characters, conversations and chat", () => {
  it("accepts a message and retrieves the committed background reply", async () => {
    const cookie = await signUp("chat@example.com");
    const character = await createCharacter(cookie);
    const conversation = await createConversation(cookie, character.id);

    const stream = await completeChatRequest(
      `/api/conversations/${conversation.id}/messages`,
      cookie,
      {
        content: "你好",
      },
    );
    expect(stream.status).toBe(202);
    expect(stream.contentType).toContain("application/json");
    const reply = stream.reply;
    if (!reply) throw new Error("缺少已提交回复");
    expect(reply.content).toContain("你好");
    expect(reply.promptSnapshotId).not.toBeNull();

    const history = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie },
    });
    const messages = await json(history, messageListSchema);
    expect(messages.map((message) => message.senderType)).toEqual(["user", "character"]);
    expect(messages[1]?.id).toBe(reply.id);
    expect(messages[1]?.promptSnapshotId).toBe(reply.promptSnapshotId);
  });

  it("lists conversations with the latest message preview ordered by activity", async () => {
    const cookie = await signUp("conversation-list@example.com");
    const character = await createCharacter(cookie);
    const active = await createConversation(cookie, character.id);
    const idle = await createConversation(cookie, character.id);
    await context.database.pool.query("update conversations set created_at = $2 where id = $1", [
      idle.id,
      new Date("2020-01-01T00:00:00.000Z"),
    ]);
    await completeChatRequest(`/api/conversations/${active.id}/messages`, cookie, {
      content: "今晚吃什么",
    });
    const messagesResponse = await fetch(`${baseUrl}/api/conversations/${active.id}/messages`, {
      headers: { cookie },
    });
    const messages = await json(messagesResponse, messageListSchema);
    const latest = messages.at(-1);
    if (!latest) throw new Error("缺少最新消息");

    const response = await fetch(`${baseUrl}/api/conversations`, { headers: { cookie } });
    expect(response.status).toBe(200);
    const conversations = conversationListSchema.parse(await response.json());
    expect(conversations.map((conversation) => conversation.id)).toEqual([active.id, idle.id]);
    expect(conversations[0]).toMatchObject({
      lastMessageAt: latest.createdAt,
      lastMessagePreview: latest.content.slice(0, 80),
    });
    expect(conversations[1]).toMatchObject({ lastMessageAt: null, lastMessagePreview: null });
  });

  it("regenerates with a sibling reply and moves the active leaf", async () => {
    const cookie = await signUp("regen@example.com");
    const character = await createCharacter(cookie);
    const conversation = await createConversation(cookie, character.id);
    await completeChatRequest(`/api/conversations/${conversation.id}/messages`, cookie, {
      content: "第一句",
    });

    const beforeResponse = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie },
    });
    const before = await json(beforeResponse, messageListSchema);
    const originalReply = before[1];
    if (!originalReply) throw new Error("缺少原始回复");

    const stream = await completeChatRequest(
      `/api/conversations/${conversation.id}/regenerate`,
      cookie,
      {
        messageId: originalReply.id,
      },
    );
    const reply = stream.reply;
    if (!reply) throw new Error("缺少已提交回复");
    expect(reply.id).not.toBe(originalReply.id);
    expect(reply.parentId).toBe(before[0]?.id);

    const afterResponse = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie },
    });
    const after = await json(afterResponse, messageListSchema);
    expect(after).toHaveLength(2);
    expect(after[1]?.id).toBe(reply.id);
    expect(after[1]?.parentId).toBe(before[0]?.id);
  });

  it("isolates conversations across users", async () => {
    const ownerCookie = await signUp("owner2@example.com");
    const character = await createCharacter(ownerCookie);
    const conversation = await createConversation(ownerCookie, character.id);
    const otherCookie = await signUp("other@example.com");

    const response = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie: otherCookie },
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "not_found" });
  });

  it("rejects an unknown conversation before accepting input", async () => {
    const cookie = await signUp("missing@example.com");
    const stream = await completeChatRequest(
      "/api/conversations/0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c11/messages",
      cookie,
      { content: "你好" },
    );
    expect(stream.status).toBe(404);
    expect(stream.body).toMatchObject({ code: "not_found", message: "会话不存在" });
  });
});

describe("attribute persona", () => {
  it("serves the curated attribute catalog", async () => {
    const cookie = await signUp("attributes@example.com");
    const response = await fetch(`${baseUrl}/api/attributes`, { headers: { cookie } });
    const catalog = attributeCatalogSchema.parse(await json(response, { parse: (value) => value }));
    expect(catalog.definitions.length).toBeGreaterThanOrEqual(70);
    expect(catalog.categoryBudgets.personality).toBe(40);
    expect(catalog.categoryLabels.personality).toBe("性格");
    expect(catalog.definitions.map((definition) => definition.id)).toContain("tsundere");
  });

  it("creates versions with weights and can activate an older version", async () => {
    const cookie = await signUp("versions@example.com");
    const character = await createCharacter(cookie, {
      tsundere: { weight: 80, locked: false },
    });

    const versionResponse = await fetch(`${baseUrl}/api/characters/${character.id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        core: { description: "安静的女仆，记得用户说过的话。" },
        attributeWeights: {
          tsundere: { weight: 40, locked: true },
          gentle: { weight: 70, locked: false },
        },
      }),
    });
    expect(versionResponse.status).toBe(201);
    const updated = characterSchema.parse(await versionResponse.json());
    expect(updated.currentVersion.version).toBe(2);
    expect(updated.currentVersion.attributeWeights).toEqual({
      tsundere: { weight: 40, locked: true },
      gentle: { weight: 70, locked: false },
    });
    const originalVersionId = updated.currentVersion.id;

    const current = await fetch(`${baseUrl}/api/characters/${character.id}`, {
      headers: { cookie },
    });
    const currentCharacter = characterSchema.parse(await current.json());
    expect(currentCharacter.currentVersion.version).toBe(2);
    void originalVersionId;
  });

  it("keeps the deep profile in snapshots and inherits it into new versions", async () => {
    const cookie = await signUp("profile@example.com");
    const profile = {
      longDescription: "她把每本书按颜色摆回去，雨天会在门口放一把伞。",
      speechStyle: "说话轻而慢，句尾偶尔带一个「嗯」。",
      relationships: "与常客保持恰到好处的距离，却记得每个人喜欢的书。",
      worldSetting: "旧城区常年下雨，书店晚上十点打烊。",
      greetingVariants: ["欢迎光临。", "外面还在下雨吗？"],
      quirks: ["会把客人留下的书签收进铁盒"],
      exampleDialogues: [{ user: "今天有点累。", assistant: "那就坐一会儿吧。" }],
      stickerPacks: [],
    };
    const createdResponse = await fetch(`${baseUrl}/api/characters`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        name: "小满",
        core: { description: "安静的女仆。" },
        profile,
      }),
    });
    expect(createdResponse.status).toBe(201);
    const created = characterSchema.parse(await createdResponse.json());
    expect(created.currentVersion.profile).toEqual(profile);

    const inheritedResponse = await fetch(`${baseUrl}/api/characters/${created.id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        core: { description: "安静的女仆，记得用户说过的话。" },
        attributeWeights: {},
      }),
    });
    expect(inheritedResponse.status).toBe(201);
    const inherited = characterSchema.parse(await inheritedResponse.json());
    expect(inherited.currentVersion.version).toBe(2);
    expect(inherited.currentVersion.profile).toEqual(profile);

    const overriddenResponse = await fetch(`${baseUrl}/api/characters/${created.id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        core: { description: "安静的女仆，记得用户说过的话。" },
        profile: { ...profile, speechStyle: "语速快，爱用感叹号。" },
        attributeWeights: {},
      }),
    });
    const overridden = characterSchema.parse(await overriddenResponse.json());
    expect(overridden.currentVersion.profile?.speechStyle).toBe("语速快，爱用感叹号。");

    const clearedResponse = await fetch(`${baseUrl}/api/characters/${created.id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        core: { description: "安静的女仆，记得用户说过的话。" },
        profile: null,
        attributeWeights: {},
      }),
    });
    const cleared = characterSchema.parse(await clearedResponse.json());
    expect(cleared.currentVersion.profile).toBeNull();
  });

  it("rejects profiles beyond the field and total limits", async () => {
    const cookie = await signUp("profile-limits@example.com");
    const create = (profile: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/characters`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ name: "小满", core: { description: "设定。" }, profile }),
      });

    const fieldResponse = await create({ longDescription: "字".repeat(20_001) });
    expect(fieldResponse.status).toBe(400);
    expect(await fieldResponse.json()).toMatchObject({ code: "bad_request" });

    const totalResponse = await create({
      longDescription: "字".repeat(20_000),
      worldSetting: "字".repeat(6_000),
      greetingVariants: Array.from({ length: 5 }, () => "字".repeat(2_000)),
    });
    expect(totalResponse.status).toBe(400);
    expect(await totalResponse.json()).toMatchObject({ code: "bad_request" });
  });

  it("rolls back to a previous version", async () => {
    const cookie = await signUp("rollback@example.com");
    const character = await createCharacter(cookie, {
      tsundere: { weight: 80, locked: false },
    });
    const detail = await fetch(`${baseUrl}/api/characters/${character.id}`, {
      headers: { cookie },
    });
    const first = characterSchema.parse(await detail.json());
    await fetch(`${baseUrl}/api/characters/${character.id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        core: { description: "安静的女仆，记得用户说过的话。" },
        attributeWeights: { gentle: { weight: 60, locked: false } },
      }),
    });

    const activate = await fetch(
      `${baseUrl}/api/characters/${character.id}/versions/${first.currentVersion.id}/activate`,
      { method: "POST", headers: { cookie } },
    );
    expect(activate.status).toBe(200);
    const restored = characterSchema.parse(await activate.json());
    expect(restored.currentVersion.id).toBe(first.currentVersion.id);
    expect(restored.currentVersion.attributeWeights).toEqual({
      tsundere: { weight: 80, locked: false },
    });
  });

  it("previews a weighted persona deterministically", async () => {
    const cookie = await signUp("preview@example.com");
    const character = await createCharacter(cookie);
    const payload = {
      attributeWeights: {
        tsundere: { weight: 80, locked: false },
        gentle: { weight: 55, locked: false },
      },
      scenario: "初次见面，她刚把书放下。",
    };
    const call = () =>
      fetch(`${baseUrl}/api/characters/${character.id}/preview`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify(payload),
      });

    const firstResponse = await call();
    expect(firstResponse.status).toBe(200);
    const first = previewPersonaResultSchema.parse(await firstResponse.json());
    const second = previewPersonaResultSchema.parse(await (await call()).json());
    expect(first.reply.length).toBeGreaterThan(0);
    expect(first.attributePlan.selections.map((selection) => selection.attributeId)).toEqual(
      expect.arrayContaining(["tsundere", "gentle"]),
    );
    expect(second.attributePlan.hash).toBe(first.attributePlan.hash);
  });

  it("stores the attribute plan in the chat prompt snapshot", async () => {
    const cookie = await signUp("snapshot@example.com");
    const character = await createCharacter(cookie, {
      tsundere: { weight: 80, locked: false },
      silver_hair: { weight: 45, locked: false },
    });
    const conversation = await createConversation(cookie, character.id);
    const stream = await completeChatRequest(
      `/api/conversations/${conversation.id}/messages`,
      cookie,
      {
        content: "你好",
      },
    );
    const reply = stream.reply;
    if (!reply) throw new Error("缺少已提交回复");

    const response = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}/messages/${reply.id}/snapshot`,
      { headers: { cookie } },
    );
    expect(response.status).toBe(200);
    const snapshot = promptSnapshotDetailSchema.parse(await response.json());
    expect(snapshot.attributePlan).not.toBeNull();
    expect(snapshot.attributePlan?.selections.map((selection) => selection.attributeId)).toEqual(
      expect.arrayContaining(["tsundere", "silver_hair"]),
    );
    expect(snapshot.templateVersion).toBe("chat-v16");
    expect(snapshot.tokenCounts.prompt).toBeGreaterThan(0);
    expect(snapshot.hash).toHaveLength(16);
  });
});

interface MockModelRequest {
  authorization: string | null;
  model: string | null;
  system: string | null;
}

describe("web managed model credentials", () => {
  const requests: MockModelRequest[] = [];
  const mockServer = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    request.on("end", () => {
      const parsed = JSON.parse(body) as {
        model?: string;
        stream?: boolean;
        messages?: Array<{ role?: string; content?: string }>;
      };
      const systemMessage = parsed.messages?.find((message) => message.role === "system");
      requests.push({
        authorization:
          typeof request.headers.authorization === "string" ? request.headers.authorization : null,
        model: parsed.model ?? null,
        system: typeof systemMessage?.content === "string" ? systemMessage.content : null,
      });
      if (
        typeof systemMessage?.content === "string" &&
        systemMessage.content.includes("角色人格编辑助手")
      ) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    patches: [{ attributeId: "tsundere", weight: 85, reason: "mock：更傲娇" }],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
          }),
        );
        return;
      }
      if (parsed.stream === true) {
        response.writeHead(200, { "content-type": "text/event-stream" });
        for (const text of ["来自 ", "mock 模型的回复"]) {
          response.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
          );
        }
        response.write(
          `data: ${JSON.stringify({
            choices: [{ delta: {} }],
            usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
          })}\n\n`,
        );
        response.write("data: [DONE]\n\n");
        response.end();
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          choices: [{ message: { content: "来自 mock 模型的回复" } }],
          usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
        }),
      );
    });
  });
  let mockBaseUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const address = mockServer.address() as AddressInfo;
    mockBaseUrl = `http://127.0.0.1:${address.port}/v1`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      mockServer.close((error) => (error ? reject(error) : resolve())),
    );
  });

  beforeEach(() => {
    requests.length = 0;
  });

  it("reports the server default before any user settings exist", async () => {
    const cookie = await signUp("settings-default@example.com");
    const response = await fetch(`${baseUrl}/api/settings/llm`, { headers: { cookie } });
    const settings = llmSettingsSchema.parse(await response.json());
    expect(settings.source).toBe("server-default");
    expect(settings.hasApiKey).toBe(false);
  });

  it("encrypts and never returns the API key", async () => {
    const cookie = await signUp("settings-save@example.com");
    const apiKey = "sk-live-integration-1234";
    const saveResponse = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey,
      }),
    });
    expect(saveResponse.status).toBe(200);
    const savedText = await saveResponse.text();
    expect(savedText).not.toContain(apiKey);
    const saved = llmSettingsSchema.parse(JSON.parse(savedText));
    expect(saved).toMatchObject({
      source: "user",
      provider: "openai-compatible",
      model: "mock-model",
      hasApiKey: true,
      apiKeyHint: "…1234",
    });

    const stored = await context.database.pool.query<{
      user_id: string;
      name: string;
      is_active: boolean;
      api_key_ciphertext: string;
    }>("select user_id, name, is_active, api_key_ciphertext from llm_provider_configs");
    const row = stored.rows[0];
    if (!row) throw new Error("缺少保存的模型设置");
    expect(row).toMatchObject({ name: "默认配置", is_active: true });
    expect(row.api_key_ciphertext).not.toContain(apiKey);
    const cipher = createSecretCipher(config.betterAuthSecret);
    expect(cipher.decrypt(row.api_key_ciphertext)).toBe(apiKey);

    const getResponse = await fetch(`${baseUrl}/api/settings/llm`, { headers: { cookie } });
    const getText = await getResponse.text();
    expect(getText).not.toContain(apiKey);
    llmSettingsSchema.parse(JSON.parse(getText));
  });

  it("uses the user's own provider and key for chat", async () => {
    const cookie = await signUp("settings-chat@example.com");
    await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey: "sk-user-key-abcd",
      }),
    });
    const character = await createCharacter(cookie);
    const conversation = await createConversation(cookie, character.id);
    const stream = await completeChatRequest(
      `/api/conversations/${conversation.id}/messages`,
      cookie,
      {
        content: "你好",
      },
    );
    const reply = stream.reply;
    if (!reply) throw new Error("缺少已提交回复");
    expect(reply.content).toBe("来自 mock 模型的回复");
    expect(requests.at(-1)).toMatchObject({
      authorization: "Bearer sk-user-key-abcd",
      model: "mock-model",
    });
  });

  it("isolates settings between users", async () => {
    const cookie = await signUp("settings-owner@example.com");
    await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey: "sk-owner-key-9999",
      }),
    });
    const otherCookie = await signUp("settings-other@example.com");
    const otherResponse = await fetch(`${baseUrl}/api/settings/llm`, {
      headers: { cookie: otherCookie },
    });
    const otherSettings = llmSettingsSchema.parse(await otherResponse.json());
    expect(otherSettings.source).toBe("server-default");
    expect(otherSettings.hasApiKey).toBe(false);
  });

  it("stores the user address per character and injects it into the prompt", async () => {
    const cookie = await signUp("address-chat@example.com");
    await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey: "sk-address-key",
      }),
    });
    const character = await createCharacter(cookie);
    const before = await fetch(`${baseUrl}/api/characters/${character.id}/address`, {
      headers: { cookie },
    });
    expect(await before.json()).toEqual({ address: null });

    const saved = await fetch(`${baseUrl}/api/characters/${character.id}/address`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ address: "阿澄" }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ address: "阿澄" });

    const conversation = await createConversation(cookie, character.id);
    await completeChatRequest(`/api/conversations/${conversation.id}/messages`, cookie, {
      content: "你好",
    });
    expect(requests.at(-1)?.system).toContain("「阿澄」");

    const cleared = await fetch(`${baseUrl}/api/characters/${character.id}/address`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ address: null }),
    });
    expect(await cleared.json()).toEqual({ address: null });
  });

  it("suggests natural-language persona patches with the user provider", async () => {
    const cookie = await signUp("persona-edit@example.com");
    await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey: "sk-edit-key",
      }),
    });
    const character = await createCharacter(cookie, { tsundere: { weight: 40, locked: false } });
    const response = await fetch(`${baseUrl}/api/characters/${character.id}/persona-edit`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ instruction: "再傲娇一点" }),
    });
    expect(response.status).toBe(200);
    const result = personaEditResultSchema.parse(await response.json());
    expect(result.patches).toEqual([
      {
        attributeId: "tsundere",
        name: "傲娇",
        beforeWeight: 40,
        afterWeight: 85,
        reason: "mock：更傲娇",
      },
    ]);
    expect(
      result.attributePlan.selections.find((selection) => selection.attributeId === "tsundere")
        ?.weight,
    ).toBe(85);
  });

  it("injects matched memories and records snapshot memory ids", async () => {
    const email = "memory-chat@example.com";
    const cookie = await signUp(email);
    const users = await context.database.pool.query<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    const userId = users.rows[0]?.id;
    if (!userId) throw new Error("缺少用户");
    await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey: "sk-memory-key",
      }),
    });
    const character = await createCharacter(cookie);
    const preference = await context.repositories.memory.insert({
      id: crypto.randomUUID(),
      userId,
      characterId: character.id,
      conversationId: null,
      realm: "companion",
      scope: "character_user",
      kind: "preference",
      content: "对方喜欢在晚上喝热牛奶。",
      importance: 8,
      confidence: 0.9,
      sensitivity: "normal",
      sourceMessageIds: [],
      extractorVersion: "test",
      dedupeKey: crypto.randomUUID(),
      embedding: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const boundary = await context.repositories.memory.insert({
      id: crypto.randomUUID(),
      userId,
      characterId: character.id,
      conversationId: null,
      realm: "companion",
      scope: "character_user",
      kind: "boundary",
      content: "不要主动提起对方的家庭。",
      importance: 9,
      confidence: 0.9,
      sensitivity: "sensitive",
      sourceMessageIds: [],
      extractorVersion: "test",
      dedupeKey: crypto.randomUUID(),
      embedding: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const conversation = await createConversation(cookie, character.id);
    const stream = await completeChatRequest(
      `/api/conversations/${conversation.id}/messages`,
      cookie,
      {
        content: "我想喝点热牛奶",
      },
    );
    const reply = stream.reply;
    if (!reply) throw new Error("缺少已提交回复");
    const system = requests.at(-1)?.system ?? "";
    expect(system).toContain("对方喜欢在晚上喝热牛奶。");
    expect(system).toContain("不要主动提起对方的家庭。");

    const snapshotResponse = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}/messages/${reply.id}/snapshot`,
      { headers: { cookie } },
    );
    const snapshot = promptSnapshotDetailSchema.parse(await snapshotResponse.json());
    expect(snapshot.memoryIds).toEqual(expect.arrayContaining([preference.id, boundary.id]));
  });

  it("tests a connection without persisting the key", async () => {
    const cookie = await signUp("settings-test@example.com");
    const resultResponse = await fetch(`${baseUrl}/api/settings/llm/test`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey: "sk-test-connection",
      }),
    });
    const result = llmSettingsTestResultSchema.parse(await resultResponse.json());
    expect(result.ok).toBe(true);
    const settingsResponse = await fetch(`${baseUrl}/api/settings/llm`, { headers: { cookie } });
    const settings = llmSettingsSchema.parse(await settingsResponse.json());
    expect(settings.source).toBe("server-default");
  });

  it("validates base urls and clears settings", async () => {
    const cookie = await signUp("settings-clear@example.com");
    const invalidResponse = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: "http://remote.example.com/v1",
        model: "mock-model",
        apiKey: "sk-key",
      }),
    });
    expect(invalidResponse.status).toBe(400);

    await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "mock-model",
        apiKey: "sk-key",
      }),
    });
    const deleteResponse = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(deleteResponse.status).toBe(204);
    const settingsResponse = await fetch(`${baseUrl}/api/settings/llm`, { headers: { cookie } });
    expect(llmSettingsSchema.parse(await settingsResponse.json()).source).toBe("server-default");
  });
});

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const header = new Uint8Array(8);
  new DataView(header.buffer).setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) header[4 + index] = type.charCodeAt(index);
  const chunk = new Uint8Array(8 + data.length + 4);
  chunk.set(header, 0);
  chunk.set(data, 8);
  return chunk;
}

function buildCharacterCardPng(card: unknown): string {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = pngChunk("IHDR", new Uint8Array(13));
  const encoder = new TextEncoder();
  const keyword = encoder.encode("chara\0");
  const payload = encoder.encode(Buffer.from(JSON.stringify(card), "utf8").toString("base64"));
  const text = pngChunk("tEXt", new Uint8Array([...keyword, ...payload]));
  const compressed = pngChunk(
    "zTXt",
    new Uint8Array([...encoder.encode("unused\0"), 0, ...deflateSync(encoder.encode("{}"))]),
  );
  const iend = pngChunk("IEND", new Uint8Array(0));
  const parts = [signature, ihdr, text, compressed, iend];
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return Buffer.from(bytes).toString("base64");
}

const cardFixture = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "沈见微",
    description: "旧城区深夜书店的店员，说话轻而慢。",
    personality: "嘴硬心软。",
    scenario: "打烊前的半小时。",
    first_mes: "欢迎光临。",
    mes_example: "用户：今天有点累。\n沈见微：坐一会儿吧。",
    tags: ["傲娇", "银发"],
    extensions: { source: "test" },
  },
};

describe("character card import and export", () => {
  it("imports a V2 card and suggests persona weights", async () => {
    const cookie = await signUp("import-v2@example.com");
    const response = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ kind: "json", card: cardFixture }),
    });
    expect(response.status).toBe(201);
    const result = characterCardImportResultSchema.parse(await response.json());
    expect(result.character.name).toBe("沈见微");
    expect(result.character.currentVersion.core).toMatchObject({
      description: cardFixture.data.description,
      personality: "嘴硬心软。",
      firstMessage: "欢迎光临。",
    });
    expect(result.character.currentVersion.attributeWeights).toEqual({});
    expect(result.suggestedAttributeWeights.tsundere).toEqual({ weight: 85, locked: false });
    expect(result.suggestedAttributeWeights.silver_hair).toEqual({ weight: 85, locked: false });
    expect(result.attributePlan.selections.length).toBeGreaterThan(0);
    expect(result.warnings).toEqual([]);
  });

  it("imports a V3 card from PNG data", async () => {
    const cookie = await signUp("import-png@example.com");
    const v3 = {
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: { ...cardFixture.data, nickname: "小满" },
    };
    const response = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ kind: "png", pngBase64: buildCharacterCardPng(v3) }),
    });
    expect(response.status).toBe(201);
    const result = characterCardImportResultSchema.parse(await response.json());
    expect(result.character.name).toBe("沈见微");
    expect(result.character.nickname).toBe("小满");
  });

  it("rejects invalid cards", async () => {
    const cookie = await signUp("import-invalid@example.com");
    const response = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ kind: "json", card: { spec: "chara_card_v2", data: {} } }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "bad_request" });

    const pngResponse = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ kind: "png", pngBase64: "aGVsbG8=" }),
    });
    expect(pngResponse.status).toBe(400);
  });

  it("exports V2 and V3 cards for the current version", async () => {
    const cookie = await signUp("export@example.com");
    const imported = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ kind: "json", card: cardFixture }),
    });
    const result = characterCardImportResultSchema.parse(await imported.json());

    const v2Response = await fetch(
      `${baseUrl}/api/characters/${result.character.id}/export?format=v2`,
      { headers: { cookie } },
    );
    expect(v2Response.status).toBe(200);
    expect(v2Response.headers.get("content-disposition")).toContain("attachment");
    const v2 = characterCardExportFileSchema.parse(await v2Response.json());
    expect(v2.spec).toBe("chara_card_v2");
    expect(v2.data.name).toBe("沈见微");
    expect(v2.data.extensions).toEqual({ source: "test" });

    const v3Response = await fetch(
      `${baseUrl}/api/characters/${result.character.id}/export?format=v3`,
      { headers: { cookie } },
    );
    const v3 = characterCardExportFileSchema.parse(await v3Response.json());
    expect(v3.spec).toBe("chara_card_v3");
    expect(v3.data.group_only_greetings).toEqual([]);
  });

  it("round trips the secho.profile extension through import and export", async () => {
    const cookie = await signUp("import-profile@example.com");
    const profile = {
      longDescription: "她在旧城区的深夜书店工作，习惯把每本书按颜色摆回去。",
      speechStyle: "说话轻而慢，句尾偶尔带一个「嗯」。",
      relationships: "与常客保持恰到好处的距离。",
      worldSetting: "旧城区常年下雨。",
      greetingVariants: ["欢迎光临。"],
      quirks: ["会把客人留下的书签收进铁盒"],
      exampleDialogues: [{ user: "今天有点累。", assistant: "那就坐一会儿吧。" }],
      stickerPacks: ["secho_books"],
    };
    const card = {
      ...cardFixture,
      data: {
        ...cardFixture.data,
        extensions: { source: "n4", secho: { profile } },
      },
    };
    const imported = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ kind: "json", card }),
    });
    expect(imported.status).toBe(201);
    const result = characterCardImportResultSchema.parse(await imported.json());
    expect(result.character.currentVersion.profile).toEqual(profile);

    const versioned = await fetch(`${baseUrl}/api/characters/${result.character.id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        core: result.character.currentVersion.core,
        attributeWeights: {},
      }),
    });
    expect(versioned.status).toBe(201);

    for (const format of ["v2", "v3"] as const) {
      const response = await fetch(
        `${baseUrl}/api/characters/${result.character.id}/export?format=${format}`,
        { headers: { cookie } },
      );
      expect(response.status).toBe(200);
      const exported = characterCardExportFileSchema.parse(await response.json());
      expect(exported.data.extensions).toEqual({
        source: "n4",
        secho: { profile },
      });
      const reimported = await fetch(`${baseUrl}/api/characters/import`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ kind: "json", card: exported }),
      });
      expect(reimported.status).toBe(201);
      const reparsed = characterCardImportResultSchema.parse(await reimported.json());
      expect(reparsed.character.currentVersion.profile).toEqual(profile);
    }
  });

  it("imports character book entries as lore entries", async () => {
    const cookie = await signUp("import-lore@example.com");
    const cardWithBook = {
      ...cardFixture,
      data: {
        ...cardFixture.data,
        character_book: {
          entries: [
            {
              keys: ["书店", "打烊"],
              content: "书店在旧城区，晚上十点打烊。",
              enabled: true,
              insertion_order: 2,
              position: "before_char",
              name: "书店",
            },
            {
              keys: [],
              content: "旧城区常年下雨。",
              constant: true,
              name: "天气",
            },
          ],
        },
      },
    };
    const response = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ kind: "json", card: cardWithBook }),
    });
    expect(response.status).toBe(201);
    const result = characterCardImportResultSchema.parse(await response.json());
    const rows = await context.database.pool.query<{
      name: string;
      keys: string[];
      constant: boolean;
      insertion_order: number;
    }>(
      "select name, keys, constant, insertion_order from lore_entries where character_version_id = $1 order by insertion_order",
      [result.character.currentVersion.id],
    );
    expect(rows.rows).toEqual([
      { name: "天气", keys: [], constant: true, insertion_order: 0 },
      { name: "书店", keys: ["书店", "打烊"], constant: false, insertion_order: 2 },
    ]);
  });

  it("serves downloadable card templates for V2 and V3", async () => {
    const cookie = await signUp("card-template@example.com");
    const formats = [
      ["2", "chara_card_v2"],
      ["3", "chara_card_v3"],
    ] as const;
    for (const [version, spec] of formats) {
      const response = await fetch(`${baseUrl}/api/character-cards/template?v=${version}`, {
        headers: { cookie },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-disposition")).toContain("attachment");
      const template = characterCardExportFileSchema.parse(await response.json());
      expect(template.spec).toBe(spec);
      expect(template.data.alternate_greetings).toEqual([]);
    }
    const defaultResponse = await fetch(`${baseUrl}/api/character-cards/template`, {
      headers: { cookie },
    });
    expect(characterCardExportFileSchema.parse(await defaultResponse.json()).spec).toBe(
      "chara_card_v3",
    );
    expect((await fetch(`${baseUrl}/api/character-cards/template`)).status).toBe(401);
  });

  it("isolates exports across users", async () => {
    const ownerCookie = await signUp("export-owner@example.com");
    const imported = await fetch(`${baseUrl}/api/characters/import`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ kind: "json", card: cardFixture }),
    });
    const ownerResult = characterCardImportResultSchema.parse(await imported.json());
    const otherCookie = await signUp("export-other@example.com");
    const response = await fetch(
      `${baseUrl}/api/characters/${ownerResult.character.id}/export?format=v3`,
      { headers: { cookie: otherCookie } },
    );
    expect(response.status).toBe(404);
  });
});

describe("built-in character presets", () => {
  it("lists the built-in preset and instantiates its content and weights", async () => {
    const cookie = await signUp("preset@example.com");
    const listResponse = await fetch(`${baseUrl}/api/character-presets`, { headers: { cookie } });
    expect(listResponse.status).toBe(200);
    const presets = characterPresetListSchema.parse(await listResponse.json());
    expect(presets).toHaveLength(3);
    expect(presets.find((preset) => preset.id === "banami_ana")).toMatchObject({
      id: "banami_ana",
      name: "八奈见杏菜",
      nickname: "杏菜",
      description: Array.from(banamiPreset.core.description).slice(0, 80).join(""),
      tags: banamiPreset.tags,
    });
    expect(presets.find((preset) => preset.id === "senjougahara_hitagi")).toMatchObject({
      name: "战场原黑仪",
      nickname: "黑仪",
      defaultAddress: "阿良良木",
    });

    expect(presets.find((preset) => preset.id === "amiya")).toMatchObject({
      name: "阿米娅",
      defaultAddress: "博士",
    });
    const amiyaResponse = await fetch(`${baseUrl}/api/character-presets/amiya/instantiate`, {
      method: "POST",
      headers: { cookie },
    });
    expect(amiyaResponse.status).toBe(201);
    const amiya = characterSchema.parse(await amiyaResponse.json());
    expect(amiya.currentVersion.profile?.relationships).toContain("博士");
    const amiyaAddress = await fetch(`${baseUrl}/api/characters/${amiya.id}/address`, {
      headers: { cookie },
    });
    expect(await amiyaAddress.json()).toMatchObject({ address: "博士" });

    const response = await fetch(`${baseUrl}/api/character-presets/banami_ana/instantiate`, {
      method: "POST",
      headers: { cookie },
    });
    expect(response.status).toBe(201);
    const character = characterSchema.parse(await response.json());
    expect(character.name).toBe(banamiPreset.name);
    expect(character.nickname).toBe(banamiPreset.nickname);
    expect(character.currentVersion.core).toEqual(banamiPreset.core);
    expect(character.currentVersion.profile).toEqual(banamiPreset.profile);
    expect(character.currentVersion.attributeWeights).toEqual(banamiPreset.attributeWeights);
    const stored = await context.database.pool.query<{ source_card: Record<string, unknown> }>(
      "select source_card from character_versions where id = $1",
      [character.currentVersion.id],
    );
    expect(stored.rows[0]?.source_card).toEqual({ preset: "banami_ana" });
  });

  it("rejects unknown presets and allows instantiating the same preset twice", async () => {
    const cookie = await signUp("preset-duplicate@example.com");
    const missing = await fetch(`${baseUrl}/api/character-presets/unknown-preset/instantiate`, {
      method: "POST",
      headers: { cookie },
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "not_found" });

    const instantiate = () =>
      fetch(`${baseUrl}/api/character-presets/banami_ana/instantiate`, {
        method: "POST",
        headers: { cookie },
      });
    const firstResponse = await instantiate();
    const secondResponse = await instantiate();
    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    const first = characterSchema.parse(await firstResponse.json());
    const second = characterSchema.parse(await secondResponse.json());
    expect(first.id).not.toBe(second.id);
    expect(first.currentVersion.id).not.toBe(second.currentVersion.id);

    const charactersResponse = await fetch(`${baseUrl}/api/characters`, { headers: { cookie } });
    const characters = characterListSchema.parse(await charactersResponse.json());
    expect(characters).toHaveLength(2);
  });
});

describe("message branches", () => {
  it("lists sibling replies and switches the active branch", async () => {
    const cookie = await signUp("branches@example.com");
    const character = await createCharacter(cookie);
    const conversation = await createConversation(cookie, character.id);
    await completeChatRequest(`/api/conversations/${conversation.id}/messages`, cookie, {
      content: "你好",
    });
    const beforeResponse = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie },
    });
    const before = messageListSchema.parse(await beforeResponse.json());
    const firstReply = before[1];
    if (!firstReply) throw new Error("缺少原始回复");

    await completeChatRequest(`/api/conversations/${conversation.id}/regenerate`, cookie, {
      messageId: firstReply.id,
    });
    const branchesResponse = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}/messages/${firstReply.id}/branches`,
      { headers: { cookie } },
    );
    expect(branchesResponse.status).toBe(200);
    const branches = messageBranchesSchema.parse(await branchesResponse.json());
    expect(branches.total).toBe(2);
    expect(branches.index).toBe(0);
    expect(branches.branches).toHaveLength(2);

    const switchResponse = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}/active-leaf`,
      {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ messageId: firstReply.id }),
      },
    );
    expect(switchResponse.status).toBe(200);
    const switched = messageListSchema.parse(await switchResponse.json());
    expect(switched.at(-1)?.id).toBe(firstReply.id);
    const afterBranches = messageBranchesSchema.parse(
      await (
        await fetch(
          `${baseUrl}/api/conversations/${conversation.id}/messages/${firstReply.id}/branches`,
          { headers: { cookie } },
        )
      ).json(),
    );
    expect(afterBranches.activeLeafId).toBe(firstReply.id);
  });
});

describe("memories", () => {
  async function userIdOf(email: string): Promise<string> {
    const rows = await context.database.pool.query<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    const row = rows.rows[0];
    if (!row) throw new Error("缺少用户");
    return row.id;
  }

  async function insertMemory(input: {
    userId: string;
    characterId: string;
    kind:
      "fact" | "preference" | "boundary" | "episode" | "summary" | "promise" | "relationship_event";
    content: string;
    importance?: number;
    sensitivity?: "normal" | "sensitive" | "secret";
  }): Promise<{ id: string }> {
    const memory = await context.repositories.memory.insert({
      id: crypto.randomUUID(),
      userId: input.userId,
      characterId: input.characterId,
      conversationId: null,
      realm: "companion",
      scope: "character_user",
      kind: input.kind,
      content: input.content,
      importance: input.importance ?? 6,
      confidence: 0.8,
      sensitivity: input.sensitivity ?? "normal",
      sourceMessageIds: [],
      extractorVersion: "test",
      dedupeKey: crypto.randomUUID(),
      embedding: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return memory;
  }

  it("lists, edits and deletes memories for the owner", async () => {
    const email = "memory-owner@example.com";
    const cookie = await signUp(email);
    const userId = await userIdOf(email);
    const character = await createCharacter(cookie);
    const memory = await insertMemory({
      userId,
      characterId: character.id,
      kind: "preference",
      content: "对方喜欢热牛奶。",
    });
    await insertMemory({
      userId,
      characterId: character.id,
      kind: "boundary",
      content: "不要主动提起对方的家庭。",
      importance: 9,
    });

    const listResponse = await fetch(`${baseUrl}/api/memories?characterId=${character.id}`, {
      headers: { cookie },
    });
    expect(listResponse.status).toBe(200);
    const list = memoryListSchema.parse(await listResponse.json());
    expect(list).toHaveLength(2);

    const patchResponse = await fetch(`${baseUrl}/api/memories/${memory.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ content: "对方喜欢晚上喝热牛奶。", importance: 9 }),
    });
    expect(patchResponse.status).toBe(200);
    expect(memorySchema.parse(await patchResponse.json())).toMatchObject({
      content: "对方喜欢晚上喝热牛奶。",
      importance: 9,
    });

    const deleteResponse = await fetch(`${baseUrl}/api/memories/${memory.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(deleteResponse.status).toBe(204);
    const afterResponse = await fetch(`${baseUrl}/api/memories?characterId=${character.id}`, {
      headers: { cookie },
    });
    expect(memoryListSchema.parse(await afterResponse.json())).toHaveLength(1);
  });

  it("isolates memories across users", async () => {
    const ownerEmail = "memory-owner2@example.com";
    const ownerCookie = await signUp(ownerEmail);
    const ownerId = await userIdOf(ownerEmail);
    const character = await createCharacter(ownerCookie);
    const memory = await insertMemory({
      userId: ownerId,
      characterId: character.id,
      kind: "fact",
      content: "对方在准备考试。",
    });
    const otherCookie = await signUp("memory-other@example.com");

    const listResponse = await fetch(`${baseUrl}/api/memories?characterId=${character.id}`, {
      headers: { cookie: otherCookie },
    });
    expect(listResponse.status).toBe(404);
    const patchResponse = await fetch(`${baseUrl}/api/memories/${memory.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: otherCookie },
      body: JSON.stringify({ importance: 2 }),
    });
    expect(patchResponse.status).toBe(404);
  });

  it("promotes a memory to the shared realm on explicit request", async () => {
    const email = "memory-shared@example.com";
    const cookie = await signUp(email);
    const userId = await userIdOf(email);
    const character = await createCharacter(cookie);
    const memory = await insertMemory({
      userId,
      characterId: character.id,
      kind: "fact",
      content: "用户住在杭州。",
    });

    const response = await fetch(`${baseUrl}/api/memories/${memory.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ realm: "shared" }),
    });

    expect(response.status).toBe(200);
    expect(memorySchema.parse(await response.json()).realm).toBe("shared");
  });
});

describe("chat modes and fixed persona", () => {
  it("creates conversations with a mode and freezes the persona for its owner", async () => {
    const cookie = await signUp("mode-freeze@example.com");
    const character = await createCharacter(cookie);

    const work = await createConversationWithMode(cookie, character.id, "work");
    expect(work.mode).toBe("work");
    const companion = await createConversation(cookie, character.id);
    expect(companion.mode).toBe("companion");

    const freezeResponse = await fetch(`${baseUrl}/api/characters/${character.id}/persona-freeze`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ frozen: true }),
    });
    expect(freezeResponse.status).toBe(200);
    expect(characterSchema.parse(await freezeResponse.json()).personaFrozen).toBe(true);

    const unfreezeResponse = await fetch(
      `${baseUrl}/api/characters/${character.id}/persona-freeze`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ frozen: false }),
      },
    );
    expect(characterSchema.parse(await unfreezeResponse.json()).personaFrozen).toBe(false);
  });

  it("rejects changing another user's persona freeze", async () => {
    const owner = await signUp("freeze-owner@example.com");
    const character = await createCharacter(owner);
    const stranger = await signUp("freeze-stranger@example.com");
    const response = await fetch(`${baseUrl}/api/characters/${character.id}/persona-freeze`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: stranger },
      body: JSON.stringify({ frozen: true }),
    });
    expect(response.status).toBe(404);
  });
});

describe("sticker previews", () => {
  it("hides stickers when no bot token or pack is configured", async () => {
    const cookie = await signUp("sticker-preview@example.com");
    const character = await createCharacter(cookie);
    const conversation = await createConversation(cookie, character.id);

    const response = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}/stickers/${encodeURIComponent("开心")}/preview`,
      { headers: { cookie } },
    );

    expect(response.status).toBe(404);
  });
});

describe("evaluation workbench", () => {
  async function ownerId(email: string): Promise<string> {
    const rows = await context.database.pool.query<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    const row = rows.rows[0];
    if (!row) throw new Error("缺少用户");
    return row.id;
  }

  async function importRun(email: string): Promise<string> {
    const userId = await ownerId(email);
    const result = await context.services.eval.importDataset(userId, {
      title: "测试评测",
      sourceHash: `hash-${email}`,
      dataset: { kind: "test" },
      model: "test-model",
      cases: [
        {
          caseKey: "case-1",
          characterName: "黑仪",
          counterpartName: "阿良良木",
          mode: "companion",
          relationship: "阿良良木",
          prehistory: [{ speaker: "user", text: "今天有空吗？" }],
          userMessages: ["陪我去书店吧。"],
          acceptableStrategies: [],
          factConstraints: [],
          scoringAnchor: null,
          samples: [
            {
              slot: "A",
              variantLabel: "调整前",
              variantConfig: { stage: "before" },
              deliveredText: "行吧。",
              rawText: "行吧。",
            },
            {
              slot: "B",
              variantLabel: "调整后",
              variantConfig: { stage: "after" },
              deliveredText: "你挑书，我站着。",
              rawText: "你挑书，我站着。",
            },
          ],
        },
        {
          caseKey: "case-2",
          characterName: "杏菜",
          counterpartName: "温水",
          mode: "companion",
          relationship: "温水",
          prehistory: [],
          userMessages: ["今天吃什么？"],
          acceptableStrategies: [],
          factConstraints: [],
          scoringAnchor: null,
          samples: [
            {
              slot: "A",
              variantLabel: "调整前",
              variantConfig: {},
              deliveredText: "随便。",
              rawText: "随便。",
            },
            {
              slot: "B",
              variantLabel: "调整后",
              variantConfig: {},
              deliveredText: "你请客的话我认真想。",
              rawText: "你请客的话我认真想。",
            },
          ],
        },
      ],
    });
    return result.run.id;
  }

  it("lists runs, serves blind candidates, records ratings and summarizes them", async () => {
    const cookie = await signUp("eval-owner@example.com");
    const runId = await importRun("eval-owner@example.com");

    const listResponse = await fetch(`${baseUrl}/api/eval/runs`, { headers: { cookie } });
    expect(listResponse.status).toBe(200);
    expect(evalRunListSchema.parse(await listResponse.json())).toHaveLength(1);

    const nextResponse = await fetch(`${baseUrl}/api/eval/runs/${runId}/next`, {
      headers: { cookie },
    });
    expect(nextResponse.status).toBe(200);
    const next = evalNextCaseSchema.parse(await nextResponse.json());
    expect(next.progress).toEqual({ total: 2, rated: 0 });
    expect(next.candidates).toHaveLength(2);
    expect(JSON.stringify(next)).not.toContain("调整前");

    const submitResponse = await fetch(
      `${baseUrl}/api/eval/runs/${runId}/cases/${next.case.caseId}/ratings`,
      {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          preference: "left",
          tags: ["语气"],
          annotations: [],
          rewrite: null,
        }),
      },
    );
    expect(submitResponse.status).toBe(200);
    const submitted = evalSubmitRatingResultSchema.parse(await submitResponse.json());
    expect(submitted.reveal.map((reveal) => reveal.variantLabel).sort()).toEqual([
      "调整前",
      "调整后",
    ]);

    const detailResponse = await fetch(`${baseUrl}/api/eval/runs/${runId}`, {
      headers: { cookie },
    });
    expect(detailResponse.status).toBe(200);
    expect(evalRunDetailSchema.parse(await detailResponse.json()).progress).toEqual({
      total: 2,
      rated: 1,
    });

    const revokeResponse = await fetch(
      `${baseUrl}/api/eval/runs/${runId}/ratings/${submitted.rating.id}/revoke`,
      { method: "POST", headers: { cookie } },
    );
    expect(revokeResponse.status).toBe(204);

    const summaryResponse = await fetch(`${baseUrl}/api/eval/runs/${runId}/summary`, {
      headers: { cookie },
    });
    expect(summaryResponse.status).toBe(200);
    expect(evalSummarySchema.parse(await summaryResponse.json())).toMatchObject({
      totalCases: 2,
      ratedCases: 0,
    });
  });

  it("hides other users' evaluation runs", async () => {
    await signUp("eval-owner-2@example.com");
    const runId = await importRun("eval-owner-2@example.com");
    const stranger = await signUp("eval-stranger@example.com");

    const response = await fetch(`${baseUrl}/api/eval/runs/${runId}/next`, {
      headers: { cookie: stranger },
    });

    expect(response.status).toBe(404);
  });
});
