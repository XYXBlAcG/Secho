import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import { telegramBindCodeSchema, telegramSettingsSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { buildApp } from "./app.ts";
import { createAppContext, type AppContext } from "./context.ts";
import { promoteConfiguredAdmins } from "./instance-admin.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const BOT_TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";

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
  await context.database.pool.query("truncate users, telegram_bot_settings cascade");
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

async function setRole(email: string, role: "user" | "admin"): Promise<void> {
  await context.database.pool.query("update users set role = $2 where lower(email) = $1", [
    email,
    role,
  ]);
}

async function roleOf(email: string): Promise<string> {
  const result = await context.database.pool.query<{ role: string }>(
    "select role from users where lower(email) = $1",
    [email],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("缺少用户");
  return row.role;
}

async function signUpAdmin(email: string): Promise<string> {
  const cookie = await signUp(email);
  await setRole(email, "admin");
  return cookie;
}

async function jsonObject(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null) throw new Error("响应不是 JSON 对象");
  return body as Record<string, unknown>;
}

describe("instance admin authorization", () => {
  it("restricts telegram singleton settings to admins", async () => {
    const member = await signUp("member@example.com");
    const anonymous = await fetch(`${baseUrl}/api/settings/telegram`);
    expect(anonymous.status).toBe(401);
    for (const method of ["GET", "PUT", "DELETE"]) {
      const init: RequestInit =
        method === "PUT"
          ? {
              method,
              headers: { "content-type": "application/json", cookie: member },
              body: JSON.stringify({ botToken: BOT_TOKEN }),
            }
          : { method, headers: { cookie: member } };
      const response = await fetch(`${baseUrl}/api/settings/telegram`, init);
      expect(response.status).toBe(403);
      expect(await jsonObject(response)).toMatchObject({
        code: "forbidden",
        message: "需要管理员权限",
      });
    }
    const stored = await context.database.pool.query("select id from telegram_bot_settings");
    expect(stored.rowCount).toBe(0);
  });

  it("lets an admin read, replace and clear the singleton token", async () => {
    const admin = await signUpAdmin("admin@example.com");
    const member = await signUp("member@example.com");
    const initial = await fetch(`${baseUrl}/api/settings/telegram`, { headers: { cookie: admin } });
    expect(initial.status).toBe(200);
    expect(telegramSettingsSchema.parse(await initial.json())).toEqual({
      hasToken: false,
      tokenHint: null,
      updatedAt: null,
    });
    const saved = await fetch(`${baseUrl}/api/settings/telegram`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: admin },
      body: JSON.stringify({ botToken: BOT_TOKEN }),
    });
    expect(saved.status).toBe(200);
    expect(telegramSettingsSchema.parse(await saved.json())).toMatchObject({ hasToken: true });
    const forbidden = await fetch(`${baseUrl}/api/settings/telegram`, {
      headers: { cookie: member },
    });
    expect(forbidden.status).toBe(403);
    const cleared = await fetch(`${baseUrl}/api/settings/telegram`, {
      method: "DELETE",
      headers: { cookie: admin },
    });
    expect(cleared.status).toBe(204);
    const after = await fetch(`${baseUrl}/api/settings/telegram`, { headers: { cookie: admin } });
    expect(telegramSettingsSchema.parse(await after.json())).toMatchObject({ hasToken: false });
  });

  it("reads the admin role from the database instead of the session", async () => {
    const cookie = await signUp("late-admin@example.com");
    const before = await fetch(`${baseUrl}/api/settings/telegram`, { headers: { cookie } });
    expect(before.status).toBe(403);
    await setRole("late-admin@example.com", "admin");
    const after = await fetch(`${baseUrl}/api/settings/telegram`, { headers: { cookie } });
    expect(after.status).toBe(200);
  });

  it("keeps telegram binding self-service for members", async () => {
    const admin = await signUpAdmin("bot-admin@example.com");
    const member = await signUp("bind-member@example.com");
    const saved = await fetch(`${baseUrl}/api/settings/telegram`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: admin },
      body: JSON.stringify({ botToken: BOT_TOKEN }),
    });
    expect(saved.status).toBe(200);
    const created = await fetch(`${baseUrl}/api/telegram/bind-code`, {
      method: "POST",
      headers: { cookie: member },
    });
    expect(created.status).toBe(201);
    expect(telegramBindCodeSchema.parse(await created.json()).code).toMatch(/^[A-Z0-9]{6}$/);
    const links = await fetch(`${baseUrl}/api/telegram/links`, { headers: { cookie: member } });
    expect(links.status).toBe(200);
    expect(await links.json()).toEqual([]);
  });

  it("promotes ADMIN_EMAILS accounts idempotently", async () => {
    await signUp("configured-admin@example.com");
    await signUp("regular@example.com");
    const promoted = await promoteConfiguredAdmins(context.database.pool, [
      "configured-admin@example.com",
    ]);
    expect(promoted).toBe(1);
    expect(await roleOf("configured-admin@example.com")).toBe("admin");
    expect(await roleOf("regular@example.com")).toBe("user");
    expect(
      await promoteConfiguredAdmins(context.database.pool, ["configured-admin@example.com"]),
    ).toBe(0);
    const cookie = await signUp("promoted@example.com");
    await promoteConfiguredAdmins(context.database.pool, ["promoted@example.com"]);
    const response = await fetch(`${baseUrl}/api/settings/telegram`, {
      headers: { cookie },
    });
    expect(response.status).toBe(200);
  });
});

describe("provider base url ssrf boundary", () => {
  it("rejects private base urls without sending requests", async () => {
    let hits = 0;
    const server = createServer((_request, response) => {
      hits += 1;
      response.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    try {
      const member = await signUp("ssrf-member@example.com");
      const loopback = await fetch(`${baseUrl}/api/settings/llm`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: member },
        body: JSON.stringify({
          provider: "openai-compatible",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: "model-a",
          apiKey: "sk-test",
        }),
      });
      expect(loopback.status).toBe(400);
      expect((await jsonObject(loopback)).code).toBe("bad_request");
      const privateIp = await fetch(`${baseUrl}/api/settings/llm`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: member },
        body: JSON.stringify({
          provider: "openai-compatible",
          baseUrl: "https://10.0.0.1/v1",
          model: "model-a",
          apiKey: "sk-test",
        }),
      });
      expect(privateIp.status).toBe(400);
      const tested = await fetch(`${baseUrl}/api/settings/llm/test`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: member },
        body: JSON.stringify({
          provider: "openai-compatible",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: "model-a",
          apiKey: "sk-test",
        }),
      });
      expect(tested.status).toBe(400);
      const providerConfig = await fetch(`${baseUrl}/api/settings/llm/providers`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: member },
        body: JSON.stringify({
          name: "内网",
          provider: "openai-compatible",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: "model-a",
          apiKey: "sk-test",
        }),
      });
      expect(providerConfig.status).toBe(400);
      expect((await jsonObject(providerConfig)).code).toBe("bad_request");
      expect(hits).toBe(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("keeps the local ollama default for members", async () => {
    const member = await signUp("ollama-member@example.com");
    const saved = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: member },
      body: JSON.stringify({ provider: "ollama", model: "llama3" }),
    });
    expect(saved.status).toBe(200);
    const body: unknown = await saved.json();
    expect(body).toMatchObject({ provider: "ollama", baseUrl: "http://127.0.0.1:11434/v1" });
  });

  it("accepts public base urls", async () => {
    const member = await signUp("public-member@example.com");
    const saved = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: member },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: "https://8.8.8.8/v1",
        model: "model-a",
        apiKey: "sk-test",
      }),
    });
    expect(saved.status).toBe(200);
    const cleared = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "DELETE",
      headers: { cookie: member },
    });
    expect(cleared.status).toBe(204);
  });
});
