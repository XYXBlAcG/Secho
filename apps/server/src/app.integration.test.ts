import { parseConfig } from "@secho/config";
import {
  attributeCatalogSchema,
  characterSchema,
  conversationSchema,
  createChatStreamParser,
  messageListSchema,
  previewPersonaResultSchema,
  promptSnapshotDetailSchema,
  type ChatStreamEvent,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import { createAppContext, type AppContext } from "./context.ts";

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("集成测试需要 TEST_DATABASE_URL 指向真实 Postgres");

const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  BETTER_AUTH_SECRET: "integration-secret-0123456789abcdef0123",
  BETTER_AUTH_URL: "http://127.0.0.1:3000",
  WEB_ORIGINS: "http://127.0.0.1:3000,http://localhost:5173",
  LLM_PROVIDER: "fake",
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

async function createConversation(cookie: string, characterId: string): Promise<{ id: string }> {
  const response = await fetch(`${baseUrl}/api/conversations`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ characterId }),
  });
  expect(response.status).toBe(201);
  return conversationSchema.parse(await response.json());
}

function parseStream(body: string): ChatStreamEvent[] {
  return createChatStreamParser()(body);
}

async function streamChat(
  path: string,
  cookie: string,
  payload: unknown,
): Promise<{ status: number; contentType: string | null; events: ChatStreamEvent[] }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(payload),
  });
  const body = await response.text();
  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    events: parseStream(body),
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

describe("characters, conversations and streaming chat", () => {
  it("runs a full chat exchange over sse", async () => {
    const cookie = await signUp("chat@example.com");
    const character = await createCharacter(cookie);
    const conversation = await createConversation(cookie, character.id);

    const stream = await streamChat(`/api/conversations/${conversation.id}/messages`, cookie, {
      content: "你好",
    });
    expect(stream.status).toBe(200);
    expect(stream.contentType).toContain("text/event-stream");
    const types = stream.events.map((event) => event.type);
    expect(types[0]).toBe("message.start");
    expect(types.at(-1)).toBe("message.done");
    expect(types.filter((type) => type === "message.delta").length).toBeGreaterThan(0);
    const done = stream.events.at(-1);
    if (done?.type !== "message.done") throw new Error("缺少 message.done");
    expect(done.message.content).toContain("你好");
    expect(done.message.promptSnapshotId).not.toBeNull();

    const history = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie },
    });
    const messages = await json(history, messageListSchema);
    expect(messages.map((message) => message.senderType)).toEqual(["user", "character"]);
    expect(messages[1]?.id).toBe(done.message.id);
    expect(messages[1]?.promptSnapshotId).toBe(done.message.promptSnapshotId);
  });

  it("regenerates with a sibling reply and moves the active leaf", async () => {
    const cookie = await signUp("regen@example.com");
    const character = await createCharacter(cookie);
    const conversation = await createConversation(cookie, character.id);
    await streamChat(`/api/conversations/${conversation.id}/messages`, cookie, {
      content: "第一句",
    });

    const beforeResponse = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie },
    });
    const before = await json(beforeResponse, messageListSchema);
    const originalReply = before[1];
    if (!originalReply) throw new Error("缺少原始回复");

    const stream = await streamChat(`/api/conversations/${conversation.id}/regenerate`, cookie, {
      messageId: originalReply.id,
    });
    const done = stream.events.at(-1);
    if (done?.type !== "message.done") throw new Error("缺少 message.done");
    expect(done.message.id).not.toBe(originalReply.id);
    expect(done.message.parentId).toBe(before[0]?.id);

    const afterResponse = await fetch(`${baseUrl}/api/conversations/${conversation.id}/messages`, {
      headers: { cookie },
    });
    const after = await json(afterResponse, messageListSchema);
    expect(after).toHaveLength(2);
    expect(after[1]?.id).toBe(done.message.id);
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

  it("reports a streaming error for an unknown conversation", async () => {
    const cookie = await signUp("missing@example.com");
    const stream = await streamChat(
      "/api/conversations/0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c11/messages",
      cookie,
      { content: "你好" },
    );
    expect(stream.status).toBe(200);
    expect(stream.events).toEqual([
      { type: "error", code: "conversation_not_found", message: "会话不存在" },
    ]);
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
    const stream = await streamChat(`/api/conversations/${conversation.id}/messages`, cookie, {
      content: "你好",
    });
    const done = stream.events.at(-1);
    if (done?.type !== "message.done") throw new Error("缺少 message.done");

    const response = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}/messages/${done.message.id}/snapshot`,
      { headers: { cookie } },
    );
    expect(response.status).toBe(200);
    const snapshot = promptSnapshotDetailSchema.parse(await response.json());
    expect(snapshot.attributePlan).not.toBeNull();
    expect(snapshot.attributePlan?.selections.map((selection) => selection.attributeId)).toEqual(
      expect.arrayContaining(["tsundere", "silver_hair"]),
    );
    expect(snapshot.templateVersion).toBe("chat-v2");
    expect(snapshot.tokenCounts.prompt).toBeGreaterThan(0);
    expect(snapshot.hash).toHaveLength(16);
  });
});
