import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import { createChatStreamParser, type ChatStreamEvent } from "@secho/contracts";
import { ChatServiceError } from "@secho/core";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { buildApp } from "./app.ts";
import { createAppContext, type AppContext } from "./context.ts";
import { toApiError } from "./http-errors.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

class GatedModelServer {
  readonly server: Server;
  requestCount = 0;
  baseUrl = "";
  private releaseFirst: (() => void) | null = null;
  private firstGate: Promise<void> = Promise.resolve();

  constructor() {
    this.server = createServer((request, response) => this.handle(request, response));
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    const address = this.server.address();
    if (!address || typeof address === "string") throw new Error("无法获取 mock 模型端口");
    this.baseUrl = `http://127.0.0.1:${address.port}/v1`;
    this.reset();
  }

  async close(): Promise<void> {
    this.releaseFirst?.();
    await new Promise<void>((resolve, reject) =>
      this.server.close((error) => (error ? reject(error) : resolve())),
    );
  }

  reset(): void {
    this.requestCount = 0;
    this.firstGate = new Promise((resolve) => {
      this.releaseFirst = resolve;
    });
  }

  completeFirst(): void {
    this.releaseFirst?.();
    this.releaseFirst = null;
  }

  private writeDelta(response: ServerResponse, text: string): void {
    if (response.destroyed || response.writableEnded) return;
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
  }

  private finish(response: ServerResponse): void {
    if (response.destroyed || response.writableEnded) return;
    response.write(
      `data: ${JSON.stringify({
        choices: [{ delta: {} }],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      })}\n\n`,
    );
    response.write("data: [DONE]\n\n");
    response.end();
  }

  private handle(request: IncomingMessage, response: ServerResponse): void {
    request.resume();
    this.requestCount += 1;
    response.writeHead(200, { "content-type": "text/event-stream" });
    if (this.requestCount === 1) {
      this.writeDelta(response, "第一段");
      const gate = this.firstGate;
      void gate.then(() => {
        this.writeDelta(response, "第二段");
        this.finish(response);
      });
      return;
    }
    this.writeDelta(response, "正常回复");
    this.finish(response);
  }
}

const model = new GatedModelServer();

let app: FastifyInstance;
let context: AppContext;
let baseUrl = "";

beforeAll(async () => {
  await model.start();
  const config = parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_SECRET: "integration-secret-0123456789abcdef0123",
    BETTER_AUTH_URL: "http://127.0.0.1:3000",
    WEB_ORIGINS: "http://127.0.0.1:3000,http://localhost:5173",
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: model.baseUrl,
    LLM_API_KEY: "test-key",
    LLM_MODEL: "mock-model",
    LLM_TIMEOUT_MS: "5000",
    LOG_LEVEL: "silent",
  });
  context = createAppContext(config);
  app = await buildApp({ config, context });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app.close();
  await context.close();
  await model.close();
});

beforeEach(async () => {
  model.reset();
  await context.database.pool.query("truncate users cascade");
});

async function signUp(email: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "并发用户", email, password: "password12345" }),
  });
  expect(response.status).toBe(200);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(cookie.length).toBeGreaterThan(0);
  return cookie;
}

async function createConversation(cookie: string): Promise<string> {
  const characterResponse = await fetch(`${baseUrl}/api/characters`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ name: "小满", core: { description: "安静的女仆。" } }),
  });
  expect(characterResponse.status).toBe(201);
  const character = (await characterResponse.json()) as { id: string };
  const conversationResponse = await fetch(`${baseUrl}/api/conversations`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ characterId: character.id }),
  });
  expect(conversationResponse.status).toBe(201);
  const conversation = (await conversationResponse.json()) as { id: string };
  return conversation.id;
}

async function userIdOf(email: string): Promise<string> {
  const rows = await context.database.pool.query<{ id: string }>(
    "select id from users where email = $1",
    [email],
  );
  const row = rows.rows[0];
  if (!row) throw new Error("缺少用户");
  return row.id;
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  message: string,
): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(message);
}

async function turnLockCount(): Promise<number> {
  const rows = await context.database.pool.query<{ count: number }>(
    "select count(*)::int as count from conversation_turns",
  );
  return rows.rows[0]?.count ?? 0;
}

async function sendChat(cookie: string, conversationId: string): Promise<Response> {
  return fetch(`${baseUrl}/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ content: "你好" }),
  });
}

async function expectNoTurnLocks(): Promise<void> {
  expect(await turnLockCount()).toBe(0);
}

describe("conversation turn lock", () => {
  it("rejects a concurrent web turn with conversation_busy while the first completes", async () => {
    const cookie = await signUp("lock-web@example.com");
    const conversationId = await createConversation(cookie);

    const first = await sendChat(cookie, conversationId);
    expect(first.status).toBe(200);
    await waitFor(() => model.requestCount === 1, "首个请求未到达模型");

    const second = await sendChat(cookie, conversationId);
    expect(second.status).toBe(200);
    const secondEvents = createChatStreamParser()(await second.text());
    expect(secondEvents).toEqual([
      { type: "error", code: "conversation_busy", message: "对方正在回复，请稍候" },
    ]);
    expect(model.requestCount).toBe(1);

    model.completeFirst();
    const firstEvents = createChatStreamParser()(await first.text());
    expect(firstEvents.at(-1)?.type).toBe("message.done");

    const stored = await context.database.pool.query<{ count: number }>(
      "select count(*)::int as count from messages where conversation_id = $1",
      [conversationId],
    );
    expect(stored.rows[0]?.count).toBe(2);
    await expectNoTurnLocks();
  });

  it("shares the same lock with direct ChatService telegram turns", async () => {
    const cookie = await signUp("lock-telegram@example.com");
    const conversationId = await createConversation(cookie);
    const ownerId = await userIdOf("lock-telegram@example.com");

    const first = await sendChat(cookie, conversationId);
    expect(first.status).toBe(200);
    await waitFor(() => model.requestCount === 1, "首个请求未到达模型");

    const events: ChatStreamEvent[] = [];
    let failure: unknown = null;
    try {
      for await (const event of context.services.chat.send({
        ownerId,
        conversationId,
        content: "来自 Telegram 的消息",
        channel: "telegram",
      }))
        events.push(event);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ChatServiceError);
    expect(failure).toMatchObject({ code: "conversation_busy" });
    expect(events).toEqual([]);
    expect(model.requestCount).toBe(1);

    model.completeFirst();
    const firstEvents = createChatStreamParser()(await first.text());
    expect(firstEvents.at(-1)?.type).toBe("message.done");
    await expectNoTurnLocks();
  });

  it("releases the lock when the client disconnects mid generation", async () => {
    const cookie = await signUp("lock-abort@example.com");
    const conversationId = await createConversation(cookie);

    const client = new AbortController();
    const first = await fetch(`${baseUrl}/api/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ content: "你好" }),
      signal: client.signal,
    });
    expect(first.status).toBe(200);
    const reader = first.body?.getReader();
    if (!reader) throw new Error("缺少流式响应");
    const decoder = new TextDecoder();
    let received = "";
    while (!received.includes('"message.delta"')) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("流在生成首个增量前结束");
      const value: unknown = chunk.value;
      if (!(value instanceof Uint8Array)) throw new Error("流式响应块不是字节");
      received += decoder.decode(value, { stream: true });
    }

    client.abort();
    await waitFor(async () => (await turnLockCount()) === 0, "客户端断开后会话锁未释放");

    const second = await sendChat(cookie, conversationId);
    const events = createChatStreamParser()(await second.text());
    expect(events.at(-1)?.type).toBe("message.done");

    const stored = await context.database.pool.query<{ count: number }>(
      "select count(*)::int as count from messages where conversation_id = $1",
      [conversationId],
    );
    expect(stored.rows[0]?.count).toBe(3);
    await expectNoTurnLocks();
  });

  it("maps conversation_busy to a 409 api error", () => {
    const mapped = toApiError(new ChatServiceError("conversation_busy", "对方正在回复，请稍候"));
    expect(mapped).toEqual({
      status: 409,
      body: { code: "conversation_busy", message: "对方正在回复，请稍候" },
    });
  });
});
