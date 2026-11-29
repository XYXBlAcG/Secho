import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import {
  apiErrorSchema,
  generatedImageSchema,
  messageListSchema,
  messageSchema,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { buildApp } from "./app.ts";
import { createAppContext, type AppContext } from "./context.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  BETTER_AUTH_SECRET: "integration-secret-0123456789abcdef0123",
  BETTER_AUTH_URL: "http://127.0.0.1:3000",
  WEB_ORIGINS: "http://127.0.0.1:3000",
  LLM_PROVIDER: "fake",
  LLM_ALLOW_PRIVATE_BASE_URLS: "true",
  LOG_LEVEL: "silent",
});

const mapping = {
  promptNodeId: "6",
  promptInput: "text",
  negativeNodeId: "7",
  negativeInput: "text",
  seedNodeId: "3",
  seedInput: "seed",
  widthNodeId: "5",
  widthInput: "width",
  heightNodeId: "5",
  heightInput: "height",
};

const workflow = {
  "3": { class_type: "KSampler", inputs: { seed: 1 } },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "" } },
  "7": { class_type: "CLIPTextEncode", inputs: { text: "" } },
  "5": { class_type: "EmptyLatentImage", inputs: { width: 512, height: 512 } },
};

type ComfyMode = "ok" | "server_error";
let comfyMode: ComfyMode = "ok";
let comfyBaseUrl = "";
let imageBytes: Buffer;
const submissions: Array<{ prompt: Record<string, { inputs: Record<string, unknown> }> }> = [];

type LlmRequest = {
  messages?: Array<{ role: string }>;
  tools?: Array<{ function?: { name?: string }; name?: string }>;
  stream?: boolean;
};
const llmRequests: LlmRequest[] = [];
let llmMode: "json-caption" | "tool-call" = "json-caption";
let llmBaseUrl = "";

function sendJson(response: ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

const comfyServer: Server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://mock");
  if (comfyMode === "server_error") {
    sendJson(response, { error: "boom" }, 500);
    return;
  }
  if (url.pathname === "/prompt" && request.method === "POST") {
    void readBody(request).then((raw) => {
      const parsed = JSON.parse(raw) as {
        prompt: Record<string, { inputs: Record<string, unknown> }>;
      };
      submissions.push({ prompt: parsed.prompt });
      sendJson(response, { prompt_id: "prompt-1" });
    });
    return;
  }
  if (url.pathname.startsWith("/history/")) {
    sendJson(response, {
      "prompt-1": {
        outputs: {
          "9": { images: [{ filename: "secho_0001.png", subfolder: "", type: "output" }] },
        },
      },
    });
    return;
  }
  if (url.pathname === "/view") {
    response.writeHead(200, { "content-type": "image/png" });
    response.end(imageBytes);
    return;
  }
  sendJson(response, { error: "not found" }, 404);
});

const llmServer: Server = createServer((request, response) => {
  void readBody(request).then((raw) => {
    const body = JSON.parse(raw) as LlmRequest;
    llmRequests.push(body);
    const hasToolResult = (body.messages ?? []).some((message) => message.role === "tool");
    if (body.stream === true) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (llmMode === "tool-call" && !hasToolResult) {
        response.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call-1",
                      type: "function",
                      function: {
                        name: "generate_image",
                        arguments: JSON.stringify({ scene: "海边的傍晚" }),
                      },
                    },
                  ],
                },
              },
            ],
          })}\n\n`,
        );
        response.write(
          `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\ndata: [DONE]\n\n`,
        );
      } else {
        response.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "给你看看。" } }] })}\n\n`,
        );
        response.write(
          `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\ndata: [DONE]\n\n`,
        );
      }
      response.end();
      return;
    }
    sendJson(response, {
      choices: [{ message: { content: "（微笑）刚拍的，给你看看。" } }],
      usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
    });
  });
});

let app: FastifyInstance;
let context: AppContext;

beforeAll(async () => {
  imageBytes = await sharp({
    create: { width: 64, height: 96, channels: 4, background: { r: 210, g: 120, b: 60, alpha: 1 } },
  })
    .png()
    .toBuffer();
  await new Promise<void>((resolve) => comfyServer.listen(0, "127.0.0.1", resolve));
  comfyBaseUrl = `http://127.0.0.1:${(comfyServer.address() as AddressInfo).port}`;
  await new Promise<void>((resolve) => llmServer.listen(0, "127.0.0.1", resolve));
  llmBaseUrl = `http://127.0.0.1:${(llmServer.address() as AddressInfo).port}/v1`;
  context = createAppContext(config);
  app = await buildApp({ config, context });
});

afterAll(async () => {
  await app.close();
  await context.close();
  await new Promise<void>((resolve, reject) =>
    comfyServer.close((error) => (error ? reject(error) : resolve())),
  );
  await new Promise<void>((resolve, reject) =>
    llmServer.close((error) => (error ? reject(error) : resolve())),
  );
});

beforeEach(async () => {
  await context.database.pool.query("truncate users, outbox cascade");
  comfyMode = "ok";
  llmMode = "json-caption";
  submissions.length = 0;
  llmRequests.length = 0;
});

interface Session {
  cookie: string;
  userId: string;
}

async function signUp(): Promise<Session> {
  const email = `${randomUUID()}@example.com`;
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/sign-up/email",
    payload: { name: "测试用户", email, password: "password12345" },
  });
  expect(response.statusCode).toBe(200);
  return {
    cookie: response.cookies.map((value) => `${value.name}=${value.value}`).join("; "),
    userId: response.json<{ user: { id: string } }>().user.id,
  };
}

async function createCharacter(session: Session): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/characters",
    headers: { cookie: session.cookie },
    payload: {
      name: "小满",
      core: { description: "银发红瞳的少女，穿白色连衣裙。", personality: "安静。" },
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

async function createConversation(session: Session, characterId: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/conversations",
    headers: { cookie: session.cookie },
    payload: { characterId },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ id: string }>().id;
}

async function createMediaProvider(session: Session): Promise<void> {
  const response = await app.inject({
    method: "POST",
    url: "/api/settings/media/providers",
    headers: { cookie: session.cookie },
    payload: { name: "家用 ComfyUI", baseUrl: comfyBaseUrl, workflow, mapping },
  });
  expect(response.statusCode).toBe(201);
}

async function configureLlm(session: Session): Promise<void> {
  const response = await app.inject({
    method: "PUT",
    url: "/api/settings/llm",
    headers: { cookie: session.cookie },
    payload: {
      provider: "openai-compatible",
      baseUrl: llmBaseUrl,
      model: "mock-model",
      apiKey: "sk-mock-key",
    },
  });
  expect(response.statusCode).toBe(200);
}

async function setup(options: { media: boolean; llm: boolean } = { media: true, llm: true }) {
  const session = await signUp();
  const characterId = await createCharacter(session);
  const conversationId = await createConversation(session, characterId);
  if (options.media) await createMediaProvider(session);
  if (options.llm) await configureLlm(session);
  return { ...session, characterId, conversationId };
}

async function getMessages(session: Session, conversationId: string) {
  const response = await app.inject({
    url: `/api/conversations/${conversationId}/messages`,
    headers: { cookie: session.cookie },
  });
  expect(response.statusCode).toBe(200);
  return messageListSchema.parse(response.json());
}

describe("POST /api/conversations/:id/media-images", () => {
  it("generates an image with an in-character caption and appends an assistant message", async () => {
    const t = await setup();
    const response = await app.inject({
      method: "POST",
      url: `/api/conversations/${t.conversationId}/media-images`,
      headers: { cookie: t.cookie },
      payload: { scene: "海边的傍晚", style: "anime" },
    });
    expect(response.statusCode).toBe(201);
    const message = messageSchema.parse(response.json());
    expect(message).toMatchObject({
      conversationId: t.conversationId,
      parentId: null,
      senderType: "character",
      senderId: t.characterId,
      content: "刚拍的，给你看看。",
      promptSnapshotId: null,
      proactiveTriggerId: null,
    });
    expect(message.media).toHaveLength(1);
    const image = generatedImageSchema.parse(message.media?.[0]);
    expect(image).toMatchObject({ characterId: t.characterId, mediaType: "image/png" });

    const messages = await getMessages(t, t.conversationId);
    expect(messages.map((row) => row.id)).toEqual([message.id]);
    expect(messages[0]?.media?.[0]?.id).toBe(image.id);

    const stored = await context.repositories.mediaAssets.findById(image.id);
    expect(stored?.prompt).toContain("场景：海边的傍晚");
    expect(stored?.prompt).toContain("anime");
    expect(submissions).toHaveLength(1);
    expect(submissions[0]?.prompt["6"]?.inputs.text).toContain("银发红瞳的少女");

    const captionRequest = llmRequests.at(-1);
    expect(captionRequest?.stream).not.toBe(true);
    const downloaded = await app.inject({
      url: `/api/media/${image.id}`,
      headers: { cookie: t.cookie },
    });
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.headers["content-type"]).toContain("image/png");
    expect(downloaded.rawPayload.byteLength).toBeGreaterThan(0);
    expect(downloaded.rawPayload.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const followUp = await app.inject({
      method: "POST",
      url: `/api/conversations/${t.conversationId}/media-images`,
      headers: { cookie: t.cookie },
      payload: { scene: "教室" },
    });
    const second = messageSchema.parse(followUp.json());
    expect(second.parentId).toBe(message.id);
    const conversation = await context.repositories.conversations.findById(t.conversationId);
    expect(conversation?.activeLeafMessageId).toBe(second.id);
  });

  it("isolates conversations and generated images between users", async () => {
    const owner = await setup();
    const stranger = await signUp();
    const created = await app.inject({
      method: "POST",
      url: `/api/conversations/${owner.conversationId}/media-images`,
      headers: { cookie: owner.cookie },
      payload: { scene: "海边" },
    });
    expect(created.statusCode).toBe(201);
    const imageId = messageSchema.parse(created.json()).media?.[0]?.id;
    if (!imageId) throw new Error("缺少生成的图片");

    for (const request of [
      app.inject({
        method: "POST",
        url: `/api/conversations/${owner.conversationId}/media-images`,
        headers: { cookie: stranger.cookie },
        payload: { scene: "海边" },
      }),
      app.inject({ url: `/api/media/${imageId}`, headers: { cookie: stranger.cookie } }),
      app.inject({
        url: `/api/conversations/${owner.conversationId}/messages`,
        headers: { cookie: stranger.cookie },
      }),
    ]) {
      const response = await request;
      expect(response.statusCode).toBe(404);
      expect(apiErrorSchema.parse(response.json()).code).toBe("not_found");
    }
  });

  it("maps missing media configuration, provider failures and invalid input", async () => {
    const unconfigured = await setup({ media: false, llm: true });
    const missing = await app.inject({
      method: "POST",
      url: `/api/conversations/${unconfigured.conversationId}/media-images`,
      headers: { cookie: unconfigured.cookie },
      payload: {},
    });
    expect(missing.statusCode).toBe(400);
    expect(apiErrorSchema.parse(missing.json())).toMatchObject({
      code: "bad_request",
      message: "未配置媒体 Provider",
    });

    const failing = await setup();
    comfyMode = "server_error";
    const failed = await app.inject({
      method: "POST",
      url: `/api/conversations/${failing.conversationId}/media-images`,
      headers: { cookie: failing.cookie },
      payload: {},
    });
    expect(failed.statusCode).toBe(502);
    expect(apiErrorSchema.parse(failed.json()).code).toBe("bad_gateway");
    expect(await getMessages(failing, failing.conversationId)).toHaveLength(0);

    comfyMode = "ok";
    const invalid = await app.inject({
      method: "POST",
      url: `/api/conversations/${failing.conversationId}/media-images`,
      headers: { cookie: failing.cookie },
      payload: { scene: "长".repeat(301) },
    });
    expect(invalid.statusCode).toBe(400);
    expect(apiErrorSchema.parse(invalid.json()).code).toBe("bad_request");
  });
});

describe("generate_image tool inside a chat turn", () => {
  async function driveTurn(conversationId: string): Promise<void> {
    const pending = await context.repositories.chatTurns.find(conversationId);
    if (!pending) throw new Error("缺少待处理回合");
    await context.repositories.chatTurns.save({ ...pending, dueAt: new Date(0) });
    await context.services.chat.processPending();
  }

  it("attaches the generated image to the reply of the same turn", async () => {
    const t = await setup();
    llmMode = "tool-call";
    const accepted = await app.inject({
      method: "POST",
      url: `/api/conversations/${t.conversationId}/messages`,
      headers: { cookie: t.cookie },
      payload: { content: "发张照片看看", clientMessageId: randomUUID() },
    });
    expect(accepted.statusCode).toBe(202);
    await driveTurn(t.conversationId);

    const messages = await getMessages(t, t.conversationId);
    expect(messages).toHaveLength(2);
    const reply = messages[1];
    expect(reply).toMatchObject({ senderType: "character", content: "给你看看。" });
    expect(reply?.media).toHaveLength(1);
    const image = generatedImageSchema.parse(reply?.media?.[0]);
    expect(image.characterId).toBe(t.characterId);
    expect(submissions).toHaveLength(1);
    expect(submissions[0]?.prompt["6"]?.inputs.text).toContain("场景：海边的傍晚");

    const firstModelRequest = llmRequests[0];
    expect(firstModelRequest?.tools?.map((tool) => tool.function?.name)).toContain(
      "generate_image",
    );
    expect(llmRequests).toHaveLength(2);

    const downloaded = await app.inject({
      url: `/api/media/${image.id}`,
      headers: { cookie: t.cookie },
    });
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.rawPayload.byteLength).toBeGreaterThan(0);
  });

  it("never offers the tool without a media provider configured", async () => {
    const t = await setup({ media: false, llm: true });
    llmMode = "tool-call";
    const accepted = await app.inject({
      method: "POST",
      url: `/api/conversations/${t.conversationId}/messages`,
      headers: { cookie: t.cookie },
      payload: { content: "发张照片看看", clientMessageId: randomUUID() },
    });
    expect(accepted.statusCode).toBe(202);
    await driveTurn(t.conversationId);
    const messages = await getMessages(t, t.conversationId);
    expect(messages).toHaveLength(2);
    expect(messages[1]?.media).toBeUndefined();
    expect(llmRequests[0]?.tools?.map((tool) => tool.function?.name)).not.toContain(
      "generate_image",
    );
    expect(submissions).toHaveLength(0);
  });
});
