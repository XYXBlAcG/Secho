import { randomUUID } from "node:crypto";
import { parseConfig } from "@secho/config";
import {
  proactiveFeedbackSchema,
  proactivePreferencesSchema,
  proactiveTriggerListSchema,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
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

interface TestUser {
  id: string;
  cookie: string;
}

async function signUp(email: string): Promise<TestUser> {
  const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "测试用户", email, password: "password12345" }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: { id: string } };
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { id: body.user.id, cookie };
}

async function createCharacter(user: TestUser): Promise<string> {
  const response = await fetch(`${baseUrl}/api/characters`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: user.cookie },
    body: JSON.stringify({
      name: "林晚",
      core: { description: "安静的图书管理员。" },
    }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { id: string };
  return body.id;
}

async function createConversation(user: TestUser, characterId: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/conversations`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: user.cookie },
    body: JSON.stringify({ characterId }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { id: string };
  return body.id;
}

async function insertTrigger(input: {
  userId: string;
  characterId: string;
  conversationId: string;
  createdAt: Date;
  kind?: "greeting" | "reconnect" | "memory_followup";
  status?: "pending" | "sent" | "skipped" | "failed";
}): Promise<string> {
  const id = randomUUID();
  await context.repositories.proactiveTriggers.insert({
    id,
    userId: input.userId,
    characterId: input.characterId,
    conversationId: input.conversationId,
    kind: input.kind ?? "greeting",
    reason: "早间问候（本地时间 9 点）",
    score: 0.8,
    status: input.status ?? "pending",
    messageId: null,
    createdAt: input.createdAt,
    decidedAt: null,
    sentAt: null,
  });
  return id;
}

async function insertMessage(input: {
  conversationId: string;
  proactiveTriggerId: string | null;
}): Promise<string> {
  const id = randomUUID();
  await context.repositories.messages.insert({
    id,
    conversationId: input.conversationId,
    parentId: null,
    senderType: "character",
    senderId: randomUUID(),
    content: "晚上好，今天过得怎么样？",
    promptSnapshotId: null,
    proactiveTriggerId: input.proactiveTriggerId,
    createdAt: new Date(),
  });
  return id;
}

async function json<T>(response: Response, schema: { parse: (value: unknown) => T }): Promise<T> {
  expect(response.status).toBeLessThan(300);
  return schema.parse(await response.json());
}

describe("proactive preferences API", () => {
  it("returns defaults and persists updates", async () => {
    const user = await signUp("preferences@example.com");
    const characterId = await createCharacter(user);
    const defaults = await json(
      await fetch(`${baseUrl}/api/characters/${characterId}/proactive-preferences`, {
        headers: { cookie: user.cookie },
      }),
      proactivePreferencesSchema,
    );
    expect(defaults).toMatchObject({
      characterId,
      enabled: true,
      frequency: "normal",
      quietStart: "23:00",
      quietEnd: "08:00",
      timezone: "UTC",
      pausedUntil: null,
    });
    const updated = await json(
      await fetch(`${baseUrl}/api/characters/${characterId}/proactive-preferences`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: user.cookie },
        body: JSON.stringify({
          enabled: false,
          frequency: "high",
          quietStart: "22:30",
          quietEnd: "07:30",
          timezone: "Asia/Shanghai",
          pausedUntil: "2026-11-18T00:00:00.000Z",
        }),
      }),
      proactivePreferencesSchema,
    );
    expect(updated).toMatchObject({
      enabled: false,
      frequency: "high",
      quietStart: "22:30",
      quietEnd: "07:30",
      timezone: "Asia/Shanghai",
      pausedUntil: "2026-11-18T00:00:00.000Z",
    });
    const reread = await json(
      await fetch(`${baseUrl}/api/characters/${characterId}/proactive-preferences`, {
        headers: { cookie: user.cookie },
      }),
      proactivePreferencesSchema,
    );
    expect(reread).toEqual(updated);
    const cleared = await json(
      await fetch(`${baseUrl}/api/characters/${characterId}/proactive-preferences`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: user.cookie },
        body: JSON.stringify({ pausedUntil: null }),
      }),
      proactivePreferencesSchema,
    );
    expect(cleared.pausedUntil).toBeNull();
  });

  it("rejects invalid quiet hours and timezones", async () => {
    const user = await signUp("invalid-preferences@example.com");
    const characterId = await createCharacter(user);
    const invalidQuiet = await fetch(
      `${baseUrl}/api/characters/${characterId}/proactive-preferences`,
      {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: user.cookie },
        body: JSON.stringify({ quietStart: "25:00" }),
      },
    );
    expect(invalidQuiet.status).toBe(400);
    const invalidTimezone = await fetch(
      `${baseUrl}/api/characters/${characterId}/proactive-preferences`,
      {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: user.cookie },
        body: JSON.stringify({ timezone: "Mars/Olympus" }),
      },
    );
    expect(invalidTimezone.status).toBe(400);
  });

  it("isolates characters between users", async () => {
    const owner = await signUp("owner-preferences@example.com");
    const stranger = await signUp("stranger-preferences@example.com");
    const characterId = await createCharacter(owner);
    const get = await fetch(`${baseUrl}/api/characters/${characterId}/proactive-preferences`, {
      headers: { cookie: stranger.cookie },
    });
    expect(get.status).toBe(404);
    const put = await fetch(`${baseUrl}/api/characters/${characterId}/proactive-preferences`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: stranger.cookie },
      body: JSON.stringify({ enabled: false }),
    });
    expect(put.status).toBe(404);
    const missing = await fetch(`${baseUrl}/api/characters/${randomUUID()}/proactive-preferences`, {
      headers: { cookie: owner.cookie },
    });
    expect(missing.status).toBe(404);
  });
});

describe("proactive triggers API", () => {
  it("lists triggers newest first with a limit", async () => {
    const user = await signUp("triggers@example.com");
    const characterId = await createCharacter(user);
    const conversationId = await createConversation(user, characterId);
    const older = await insertTrigger({
      userId: user.id,
      characterId,
      conversationId,
      createdAt: new Date("2026-11-16T08:00:00.000Z"),
    });
    const newer = await insertTrigger({
      userId: user.id,
      characterId,
      conversationId,
      createdAt: new Date("2026-11-16T09:00:00.000Z"),
      kind: "memory_followup",
      status: "sent",
    });
    const list = await json(
      await fetch(`${baseUrl}/api/characters/${characterId}/proactive-triggers`, {
        headers: { cookie: user.cookie },
      }),
      proactiveTriggerListSchema,
    );
    expect(list.map((item) => item.id)).toEqual([newer, older]);
    expect(list[0]).toMatchObject({ kind: "memory_followup", status: "sent", messageId: null });
    const limited = await json(
      await fetch(`${baseUrl}/api/characters/${characterId}/proactive-triggers?limit=1`, {
        headers: { cookie: user.cookie },
      }),
      proactiveTriggerListSchema,
    );
    expect(limited).toHaveLength(1);
    expect(limited[0]?.id).toBe(newer);
  });

  it("rejects invalid limits and foreign characters", async () => {
    const user = await signUp("trigger-limits@example.com");
    const stranger = await signUp("trigger-stranger@example.com");
    const characterId = await createCharacter(user);
    const invalidLimit = await fetch(
      `${baseUrl}/api/characters/${characterId}/proactive-triggers?limit=0`,
      { headers: { cookie: user.cookie } },
    );
    expect(invalidLimit.status).toBe(400);
    const foreign = await fetch(`${baseUrl}/api/characters/${characterId}/proactive-triggers`, {
      headers: { cookie: stranger.cookie },
    });
    expect(foreign.status).toBe(404);
  });
});

describe("proactive feedback API", () => {
  it("records feedback for a proactive message", async () => {
    const user = await signUp("feedback@example.com");
    const characterId = await createCharacter(user);
    const conversationId = await createConversation(user, characterId);
    const triggerId = await insertTrigger({
      userId: user.id,
      characterId,
      conversationId,
      createdAt: new Date(),
      status: "sent",
    });
    const messageId = await insertMessage({ conversationId, proactiveTriggerId: triggerId });
    const response = await fetch(`${baseUrl}/api/messages/${messageId}/proactive-feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: user.cookie },
      body: JSON.stringify({ rating: "like", note: "正好想聊" }),
    });
    expect(response.status).toBe(201);
    const feedback = proactiveFeedbackSchema.parse(await response.json());
    expect(feedback).toMatchObject({
      characterId,
      messageId,
      triggerId,
      rating: "like",
      note: "正好想聊",
    });
    const duplicate = await fetch(`${baseUrl}/api/messages/${messageId}/proactive-feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: user.cookie },
      body: JSON.stringify({ rating: "dislike" }),
    });
    expect(duplicate.status).toBe(400);
  });

  it("rejects feedback on messages that are not proactive", async () => {
    const user = await signUp("feedback-normal@example.com");
    const characterId = await createCharacter(user);
    const conversationId = await createConversation(user, characterId);
    const messageId = await insertMessage({ conversationId, proactiveTriggerId: null });
    const response = await fetch(`${baseUrl}/api/messages/${messageId}/proactive-feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: user.cookie },
      body: JSON.stringify({ rating: "like" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { code: string };
    expect(body.code).toBe("bad_request");
  });

  it("hides messages from other users and missing messages", async () => {
    const owner = await signUp("feedback-owner@example.com");
    const stranger = await signUp("feedback-stranger@example.com");
    const characterId = await createCharacter(owner);
    const conversationId = await createConversation(owner, characterId);
    const triggerId = await insertTrigger({
      userId: owner.id,
      characterId,
      conversationId,
      createdAt: new Date(),
      status: "sent",
    });
    const messageId = await insertMessage({ conversationId, proactiveTriggerId: triggerId });
    const foreign = await fetch(`${baseUrl}/api/messages/${messageId}/proactive-feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: stranger.cookie },
      body: JSON.stringify({ rating: "like" }),
    });
    expect(foreign.status).toBe(404);
    const missing = await fetch(`${baseUrl}/api/messages/${randomUUID()}/proactive-feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ rating: "like" }),
    });
    expect(missing.status).toBe(404);
  });

  it("rejects invalid feedback payloads", async () => {
    const user = await signUp("feedback-invalid@example.com");
    const characterId = await createCharacter(user);
    const conversationId = await createConversation(user, characterId);
    const messageId = await insertMessage({ conversationId, proactiveTriggerId: null });
    const response = await fetch(`${baseUrl}/api/messages/${messageId}/proactive-feedback`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: user.cookie },
      body: JSON.stringify({ rating: "love" }),
    });
    expect(response.status).toBe(400);
  });
});
