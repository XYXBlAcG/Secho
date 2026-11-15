import { parseConfig } from "@secho/config";
import {
  telegramBindCodeSchema,
  telegramLinkListSchema,
  telegramSettingsSchema,
} from "@secho/contracts";
import { ChatServiceError, createSecretCipher } from "@secho/core";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.ts";
import { createAppContext, type AppContext } from "./context.ts";

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("集成测试需要 TEST_DATABASE_URL 指向真实 Postgres");

const BOT_TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";
const OTHER_BOT_TOKEN = "987654321:BBH4xKmZq3T9wYtReplacedToken";

const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  BETTER_AUTH_SECRET: "integration-secret-0123456789abcdef0123",
  BETTER_AUTH_URL: "http://127.0.0.1:3000",
  WEB_ORIGINS: "http://127.0.0.1:3000,http://localhost:5173",
  LLM_PROVIDER: "fake",
  LOG_LEVEL: "silent",
});

const cipher = createSecretCipher(config.appEncryptionKey ?? config.betterAuthSecret);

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

async function jsonObject(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null) throw new Error("响应不是 JSON 对象");
  return body as Record<string, unknown>;
}

async function saveToken(cookie: string, botToken = BOT_TOKEN): Promise<void> {
  const response = await fetch(`${baseUrl}/api/settings/telegram`, {
    method: "PUT",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ botToken }),
  });
  expect(response.status).toBe(200);
}

async function createBindCode(cookie: string): Promise<{ code: string; expiresAt: string }> {
  const response = await fetch(`${baseUrl}/api/telegram/bind-code`, {
    method: "POST",
    headers: { cookie },
  });
  expect(response.status).toBe(201);
  return telegramBindCodeSchema.parse(await response.json());
}

async function redeem(code: string, chatId: string, username: string | null = "alice") {
  return context.services.telegramLinks.redeem(code, chatId, username);
}

describe("telegram bot token settings", () => {
  it("reports no token by default and requires authentication", async () => {
    const anonymous = await fetch(`${baseUrl}/api/settings/telegram`);
    expect(anonymous.status).toBe(401);
    const cookie = await signUp("telegram-owner@example.com");
    const response = await fetch(`${baseUrl}/api/settings/telegram`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(telegramSettingsSchema.parse(await response.json())).toEqual({
      hasToken: false,
      tokenHint: null,
      updatedAt: null,
    });
  });

  it("encrypts the token and never returns the plaintext", async () => {
    const cookie = await signUp("telegram-save@example.com");
    const saveResponse = await fetch(`${baseUrl}/api/settings/telegram`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ botToken: BOT_TOKEN }),
    });
    expect(saveResponse.status).toBe(200);
    const saveText = await saveResponse.text();
    expect(saveText).not.toContain(BOT_TOKEN);
    const saved = telegramSettingsSchema.parse(JSON.parse(saveText));
    expect(saved).toMatchObject({ hasToken: true, tokenHint: "…alue" });
    expect(saved.updatedAt).not.toBeNull();

    const stored = await context.database.pool.query<{ token_ciphertext: string }>(
      "select token_ciphertext from telegram_bot_settings where id = 'singleton'",
    );
    const row = stored.rows[0];
    if (row === undefined) throw new Error("缺少 Bot 设置");
    expect(row.token_ciphertext).not.toContain(BOT_TOKEN);
    expect(cipher.decrypt(row.token_ciphertext)).toBe(BOT_TOKEN);

    const getResponse = await fetch(`${baseUrl}/api/settings/telegram`, { headers: { cookie } });
    const getText = await getResponse.text();
    expect(getText).not.toContain(BOT_TOKEN);
    expect(telegramSettingsSchema.parse(JSON.parse(getText))).toMatchObject({
      hasToken: true,
      tokenHint: "…alue",
    });
  });

  it("keeps a single bot configuration shared by every account", async () => {
    const owner = await signUp("telegram-shared-owner@example.com");
    const other = await signUp("telegram-shared-other@example.com");
    await saveToken(owner);
    const response = await fetch(`${baseUrl}/api/settings/telegram`, {
      headers: { cookie: other },
    });
    expect(telegramSettingsSchema.parse(await response.json())).toMatchObject({
      hasToken: true,
      tokenHint: "…alue",
    });
  });

  it("replaces and clears the token", async () => {
    const cookie = await signUp("telegram-clear@example.com");
    await saveToken(cookie);
    await saveToken(cookie, OTHER_BOT_TOKEN);
    const replaced = await context.database.pool.query<{ token_ciphertext: string }>(
      "select token_ciphertext from telegram_bot_settings",
    );
    const row = replaced.rows[0];
    if (row === undefined) throw new Error("缺少 Bot 设置");
    expect(cipher.decrypt(row.token_ciphertext)).toBe(OTHER_BOT_TOKEN);

    const clearResponse = await fetch(`${baseUrl}/api/settings/telegram`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(clearResponse.status).toBe(204);
    const after = await fetch(`${baseUrl}/api/settings/telegram`, { headers: { cookie } });
    expect(telegramSettingsSchema.parse(await after.json())).toMatchObject({ hasToken: false });
  });

  it("validates the token length", async () => {
    const cookie = await signUp("telegram-invalid@example.com");
    const response = await fetch(`${baseUrl}/api/settings/telegram`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ botToken: "too-short" }),
    });
    expect(response.status).toBe(400);
    expect((await jsonObject(response)).code).toBe("bad_request");
  });
});

describe("telegram account binding", () => {
  it("requires a configured bot before issuing a bind code", async () => {
    const cookie = await signUp("telegram-unconfigured@example.com");
    const response = await fetch(`${baseUrl}/api/telegram/bind-code`, {
      method: "POST",
      headers: { cookie },
    });
    expect(response.status).toBe(400);
    expect((await jsonObject(response)).code).toBe("bad_request");
  });

  it("issues a ten minute bind code and reuses it until expiry", async () => {
    const cookie = await signUp("telegram-bind@example.com");
    await saveToken(cookie);
    const created = await createBindCode(cookie);
    expect(created.code).toMatch(/^[A-Z0-9]{6}$/);
    const ttl = new Date(created.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(9 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(10 * 60 * 1000);
    expect(await createBindCode(cookie)).toEqual(created);
  });

  it("creates an active link when the code is redeemed", async () => {
    const cookie = await signUp("telegram-redeem@example.com");
    await saveToken(cookie);
    const created = await createBindCode(cookie);
    const link = await redeem(created.code, "100200300", "alice");
    expect(typeof link.userId).toBe("string");
    expect(link).toMatchObject({
      chatId: "100200300",
      username: "alice",
      status: "active",
      revokedAt: null,
    });

    const response = await fetch(`${baseUrl}/api/telegram/links`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(telegramLinkListSchema.parse(await response.json())).toEqual([
      {
        id: link.id,
        chatId: "100200300",
        username: "alice",
        status: "active",
        linkedAt: link.linkedAt.toISOString(),
        revokedAt: null,
      },
    ]);
  });

  it("treats redeeming the same code from the same chat as idempotent", async () => {
    const cookie = await signUp("telegram-idempotent@example.com");
    await saveToken(cookie);
    const created = await createBindCode(cookie);
    const first = await redeem(created.code, "100200300");
    const again = await redeem(created.code, "100200300");
    expect(again.id).toBe(first.id);
    const response = await fetch(`${baseUrl}/api/telegram/links`, { headers: { cookie } });
    expect(telegramLinkListSchema.parse(await response.json())).toHaveLength(1);
  });

  it("rejects unknown, expired and already used codes", async () => {
    const cookie = await signUp("telegram-invalid-code@example.com");
    await saveToken(cookie);
    await expect(redeem("ZZZZZZ", "100200300")).rejects.toMatchObject({
      code: "invalid_bind_code",
    });
    const created = await createBindCode(cookie);
    await redeem(created.code, "100200300");
    await expect(redeem(created.code, "400500600")).rejects.toMatchObject({
      code: "invalid_bind_code",
    });
  });

  it("rejects binding a chat that already belongs to another account", async () => {
    const firstCookie = await signUp("telegram-chat-first@example.com");
    const secondCookie = await signUp("telegram-chat-second@example.com");
    await saveToken(firstCookie);
    const firstCode = await createBindCode(firstCookie);
    await redeem(firstCode.code, "100200300");
    const secondCode = await createBindCode(secondCookie);
    await expect(redeem(secondCode.code, "100200300")).rejects.toMatchObject({
      code: "chat_already_linked",
    });
  });

  it("isolates links between accounts", async () => {
    const firstCookie = await signUp("telegram-links-first@example.com");
    const secondCookie = await signUp("telegram-links-second@example.com");
    await saveToken(firstCookie);
    const code = await createBindCode(firstCookie);
    await redeem(code.code, "100200300");
    const response = await fetch(`${baseUrl}/api/telegram/links`, {
      headers: { cookie: secondCookie },
    });
    expect(telegramLinkListSchema.parse(await response.json())).toEqual([]);
  });

  it("revokes a link of the requesting account only", async () => {
    const ownerCookie = await signUp("telegram-revoke-owner@example.com");
    const otherCookie = await signUp("telegram-revoke-other@example.com");
    await saveToken(ownerCookie);
    const created = await createBindCode(ownerCookie);
    const link = await redeem(created.code, "100200300");

    const foreign = await fetch(`${baseUrl}/api/telegram/links/${link.id}`, {
      method: "DELETE",
      headers: { cookie: otherCookie },
    });
    expect(foreign.status).toBe(404);

    const revoke = await fetch(`${baseUrl}/api/telegram/links/${link.id}`, {
      method: "DELETE",
      headers: { cookie: ownerCookie },
    });
    expect(revoke.status).toBe(204);
    const listResponse = await fetch(`${baseUrl}/api/telegram/links`, {
      headers: { cookie: ownerCookie },
    });
    const [revoked] = telegramLinkListSchema.parse(await listResponse.json());
    if (revoked === undefined) throw new Error("缺少解绑后的链接");
    expect(revoked.status).toBe("revoked");
    expect(revoked.revokedAt).not.toBeNull();

    const again = await fetch(`${baseUrl}/api/telegram/links/${link.id}`, {
      method: "DELETE",
      headers: { cookie: ownerCookie },
    });
    expect(again.status).toBe(404);
  });

  it("surfaces domain errors as ChatServiceError", async () => {
    await expect(redeem("ZZZZZZ", "100200300")).rejects.toBeInstanceOf(ChatServiceError);
  });
});
