import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { buildApp } from "./app.ts";
import { createAppContext } from "./context.ts";
import { ChatTurnRunner } from "./chat-turn-runner.ts";

const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: resolveTestDatabaseUrl(process.env),
  BETTER_AUTH_SECRET: "integration-secret-0123456789abcdef0123",
  BETTER_AUTH_URL: "http://localhost:3000",
  WEB_ORIGINS: "http://localhost:3000",
  LLM_PROVIDER: "fake",
  LLM_ALLOW_PRIVATE_BASE_URLS: "true",
  LOG_LEVEL: "silent",
});
const context = createAppContext(config);
const app = await buildApp({ config, context });
let calls = 0;
let holdFirst = false;
let replyText = "公开回复";
let held: ServerResponse | null = null;
let modelUrl = "";
const model = createServer((request, response) => {
  request.resume();
  calls++;
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(
    `data: ${JSON.stringify({ choices: [{ delta: { content: holdFirst && calls === 1 ? "不可公开的草稿" : replyText } }] })}\n\n`,
  );
  if (holdFirst && calls === 1) {
    held = response;
    return;
  }
  response.end(
    `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } })}\n\ndata: [DONE]\n\n`,
  );
});
const runner = new ChatTurnRunner(context.services.chat, () => {});

beforeAll(async () => {
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
afterAll(async () => {
  held?.end();
  await runner.stop();
  await app.close();
  await context.close();
  await new Promise<void>((r) => model.close(() => r()));
});
beforeEach(async () => {
  held?.end();
  held = null;
  await runner.stop();
  calls = 0;
  holdFirst = false;
  replyText = "公开回复";
  await context.database.pool.query("truncate users, outbox cascade");
});

async function setup(email = `${randomUUID()}@example.com`) {
  const signup = await app.inject({
    method: "POST",
    url: "/api/auth/sign-up/email",
    payload: { name: "测试", email, password: "password12345" },
  });
  expect(signup.statusCode).toBe(200);
  const cookie = signup.cookies.map((value) => `${value.name}=${value.value}`).join("; ");
  const headers = { cookie };
  const characterResponse = await app.inject({
    method: "POST",
    url: "/api/characters",
    headers,
    payload: { name: "角色", core: { description: "测试角色" } },
  });
  const characterId = characterResponse.json<{ id: string }>().id;
  const conversationResponse = await app.inject({
    method: "POST",
    url: "/api/conversations",
    headers,
    payload: { characterId },
  });
  const conversationId = conversationResponse.json<{ id: string }>().id;
  const userId = signup.json<{ user: { id: string } }>().user.id;
  await context.services.llmProviderConfigs.create(userId, {
    name: "测试模型",
    provider: "openai-compatible",
    baseUrl: modelUrl,
    model: "mock",
    apiKey: "test-key",
  });
  const send = (content: string, clientMessageId = randomUUID()) =>
    app.inject({
      method: "POST",
      url: `/api/conversations/${conversationId}/messages`,
      headers,
      payload: { content, clientMessageId },
    });
  return { headers, characterId, conversationId, send };
}

async function waitFor(predicate: () => Promise<boolean>) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("等待后台回合超时");
}

async function makeDue(conversationId: string) {
  await context.database.pool.query("update chat_turns set due_at=now() where conversation_id=$1", [
    conversationId,
  ]);
}

describe("asynchronous chat HTTP lifecycle", () => {
  it("acknowledges durable messages independently of generation and returns one merged reply", async () => {
    const t = await setup();
    const key = randomUUID();
    const first = await t.send("第一句", key);
    expect(first.statusCode).toBe(202);
    const retry = await t.send("第一句", key);
    expect(retry.json<{ id: string }>().id).toBe(first.json<{ id: string }>().id);
    expect((await t.send("补充一句")).statusCode).toBe(202);
    expect(calls).toBe(0);
    await makeDue(t.conversationId);
    runner.start();
    await waitFor(
      async () =>
        (
          await context.services.chat.status(
            (await context.repositories.conversations.findById(t.conversationId))!.ownerId,
            t.conversationId,
          )
        ).status === "idle",
    );
    const history = await app.inject({
      url: `/api/conversations/${t.conversationId}/messages`,
      headers: t.headers,
    });
    expect(history.json<Array<{ content: string }>>().map((m) => m.content)).toEqual([
      "第一句",
      "补充一句",
      "公开回复",
    ]);
    expect(calls).toBe(1);
  });

  it("cancels an unpublished draft on new input without blocking intake or exposing partial text", async () => {
    const t = await setup();
    holdFirst = true;
    await t.send("第一句");
    await makeDue(t.conversationId);
    runner.start();
    await waitFor(async () => calls === 1);
    expect((await t.send("后面的补充")).statusCode).toBe(202);
    await makeDue(t.conversationId);
    await waitFor(async () => calls === 2);
    await waitFor(
      async () =>
        (
          await app.inject({
            url: `/api/conversations/${t.conversationId}/turn`,
            headers: t.headers,
          })
        ).json<{ status: string }>().status === "idle",
    );
    const history = (
      await app.inject({
        url: `/api/conversations/${t.conversationId}/messages`,
        headers: t.headers,
      })
    ).json<Array<{ content: string }>>();
    expect(history.map((m) => m.content)).toEqual(["第一句", "后面的补充", "公开回复"]);
    const usage = await context.database.pool.query<{ estimated: boolean }>(
      "select estimated from usage_events order by created_at",
    );
    expect(usage.rows).toHaveLength(2);
    expect(usage.rows[0]!.estimated).toBe(true);
  });

  it("keeps private role state out of HTTP history and protects character deletion by owner", async () => {
    const t = await setup();
    replyText = '晚点聊。<secho:state>{"intentions":[],"topics":[]}</secho:state>';
    await t.send("hello");
    await makeDue(t.conversationId);
    await context.services.chat.processPending();
    const history = await app.inject({
      url: `/api/conversations/${t.conversationId}/messages`,
      headers: t.headers,
    });
    expect(history.body).not.toContain("roleState");
    expect(history.body).not.toContain("secho:state");
    const other = await setup();
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/characters/${t.characterId}`,
          headers: other.headers,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/characters/${t.characterId}`,
          headers: t.headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ url: `/api/conversations/${t.conversationId}/turn`, headers: t.headers }))
        .statusCode,
    ).toBe(404);
  });
});
