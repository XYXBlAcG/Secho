import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import { createChatStreamParser, type ChatStreamEvent } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { buildApp } from "./app.ts";
import { createAppContext, type AppContext } from "./context.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);
const STREAM_INTERVAL_MS = 20;

class MockModelServer {
  readonly server: Server;
  requestCount = 0;
  abortedRequests = 0;
  completedRequests = 0;
  endlessFirstStream = false;
  baseUrl = "";
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.server = createServer((request, response) => this.handle(request, response));
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    const address = this.server.address();
    if (!address || typeof address === "string") throw new Error("无法获取 mock 模型端口");
    this.baseUrl = `http://127.0.0.1:${address.port}/v1`;
  }

  async close(): Promise<void> {
    this.stopStreaming();
    await new Promise<void>((resolve, reject) =>
      this.server.close((error) => (error ? reject(error) : resolve())),
    );
  }

  reset(): void {
    this.stopStreaming();
    this.requestCount = 0;
    this.abortedRequests = 0;
    this.completedRequests = 0;
    this.endlessFirstStream = false;
  }

  private stopStreaming(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private writeDelta(response: ServerResponse, text: string): void {
    if (response.destroyed || response.writableEnded) return;
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
  }

  private handle(request: IncomingMessage, response: ServerResponse): void {
    request.resume();
    this.requestCount += 1;
    const call = this.requestCount;
    let finished = false;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.on("close", () => {
      this.stopStreaming();
      if (!finished) this.abortedRequests += 1;
    });
    this.writeDelta(response, call === 1 ? "第一段" : "正常回复");
    if (call === 1 && this.endlessFirstStream) {
      this.timer = setInterval(() => this.writeDelta(response, "…"), STREAM_INTERVAL_MS);
      return;
    }
    finished = true;
    this.completedRequests += 1;
    response.write(
      `data: ${JSON.stringify({
        choices: [{ delta: {} }],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      })}\n\n`,
    );
    response.write("data: [DONE]\n\n");
    response.end();
  }
}

const model = new MockModelServer();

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
    body: JSON.stringify({ name: "断连用户", email, password: "password12345" }),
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

async function waitFor(predicate: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(message);
}

async function sendChat(
  cookie: string,
  conversationId: string,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(`${baseUrl}/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ content: "你好" }),
    ...(signal ? { signal } : {}),
  });
}

async function completedChat(cookie: string, conversationId: string): Promise<ChatStreamEvent[]> {
  const response = await sendChat(cookie, conversationId);
  expect(response.status).toBe(200);
  const body = await response.text();
  return createChatStreamParser()(body);
}

describe("sse cancellation", () => {
  it("cancels generation when the client disconnects before the reply completes", async () => {
    model.endlessFirstStream = true;
    const cookie = await signUp("disconnect@example.com");
    const conversationId = await createConversation(cookie);

    const client = new AbortController();
    const response = await sendChat(cookie, conversationId, client.signal);
    expect(response.status).toBe(200);
    const reader = response.body?.getReader();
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
    await waitFor(() => model.abortedRequests > 0, "客户端断开后模型请求未被取消");

    const stored = await context.database.pool.query<{ sender_type: string }>(
      "select sender_type from messages where conversation_id = $1 order by created_at",
      [conversationId],
    );
    expect(stored.rows.map((row) => row.sender_type)).toEqual(["user"]);
    const snapshots = await context.database.pool.query<{ count: string }>(
      "select count(*) from prompt_snapshots where conversation_id = $1",
      [conversationId],
    );
    expect(snapshots.rows[0]?.count).toBe("1");

    const events = await completedChat(cookie, conversationId);
    expect(events.map((event) => event.type)).toEqual([
      "message.start",
      "message.delta",
      "message.done",
    ]);
    expect(model.abortedRequests).toBe(1);
    expect(model.completedRequests).toBe(1);
  });

  it("keeps the stream alive when the client stays connected", async () => {
    const cookie = await signUp("connected@example.com");
    const conversationId = await createConversation(cookie);

    const events = await completedChat(cookie, conversationId);

    expect(events.at(-1)?.type).toBe("message.done");
    expect(model.abortedRequests).toBe(0);
    expect(model.completedRequests).toBe(1);
  });
});
