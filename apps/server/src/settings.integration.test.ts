import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import {
  apiErrorSchema,
  llmProviderConfigListSchema,
  llmProviderConfigSchema,
  llmSettingsSchema,
  llmSettingsTestResultSchema,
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

interface MockModelRequest {
  authorization: string | null;
  model: string | null;
}

let app: FastifyInstance;
let context: AppContext;
let baseUrl: string;

const requests: MockModelRequest[] = [];
const mockServer = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk: Buffer) => {
    body += chunk.toString("utf8");
  });
  request.on("end", () => {
    const parsed = JSON.parse(body) as { model?: string };
    requests.push({
      authorization:
        typeof request.headers.authorization === "string" ? request.headers.authorization : null,
      model: parsed.model ?? null,
    });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        choices: [{ message: { content: "ok" } }],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      }),
    );
  });
});
let mockBaseUrl = "";

beforeAll(async () => {
  context = createAppContext(config);
  app = await buildApp({ config, context });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("无法获取测试服务端口");
  baseUrl = `http://127.0.0.1:${address.port}`;
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const mockAddress = mockServer.address() as AddressInfo;
  mockBaseUrl = `http://127.0.0.1:${mockAddress.port}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    mockServer.close((error) => (error ? reject(error) : resolve())),
  );
  await app.close();
  await context.close();
});

beforeEach(async () => {
  await context.database.pool.query("truncate users cascade");
  requests.length = 0;
});

async function signUp(email: string): Promise<{ cookie: string; userId: string }> {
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
  const stored = await context.database.pool.query<{ id: string }>(
    "select id from users where email = $1",
    [email],
  );
  const userId = stored.rows[0]?.id;
  if (!userId) throw new Error("缺少用户");
  return { cookie, userId };
}

function providerInput(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "主配置",
    provider: "openai-compatible",
    baseUrl: mockBaseUrl,
    model: "mock-model",
    apiKey: "sk-integration-key-1234",
    ...patch,
  };
}

async function createProvider(
  cookie: string,
  input: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${baseUrl}/api/settings/llm/providers`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(input),
  });
  return { status: response.status, body: await response.json() };
}

async function listProviders(cookie: string) {
  const response = await fetch(`${baseUrl}/api/settings/llm/providers`, { headers: { cookie } });
  expect(response.status).toBe(200);
  return llmProviderConfigListSchema.parse(await response.json());
}

async function expectProviderNotFound(
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<void> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      cookie,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  expect(response.status).toBe(404);
  expect(apiErrorSchema.parse(await response.json()).code).toBe("not_found");
}

describe("multi provider configs API", () => {
  it("lists nothing before any config exists", async () => {
    const { cookie } = await signUp("providers-empty@example.com");
    await expect(listProviders(cookie)).resolves.toEqual([]);
  });

  it("creates a config, encrypts the key and masks it in responses", async () => {
    const { cookie } = await signUp("providers-create@example.com");
    const created = await createProvider(cookie, providerInput());
    expect(created.status).toBe(201);
    const body = JSON.stringify(created.body);
    expect(body).not.toContain("sk-integration-key-1234");
    const parsed = llmProviderConfigSchema.parse(created.body);
    expect(parsed).toMatchObject({
      name: "主配置",
      provider: "openai-compatible",
      baseUrl: mockBaseUrl,
      model: "mock-model",
      hasApiKey: true,
      apiKeyHint: "…1234",
      isActive: true,
    });

    const stored = await context.database.pool.query<{
      name: string;
      is_active: boolean;
      api_key_ciphertext: string;
    }>("select name, is_active, api_key_ciphertext from llm_provider_configs");
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]).toMatchObject({ name: "主配置", is_active: true });
    expect(stored.rows[0]?.api_key_ciphertext).not.toContain("sk-integration-key-1234");

    const listed = await listProviders(cookie);
    expect(listed.map((item) => item.id)).toEqual([parsed.id]);
  });

  it("activates a single config and makes it the resolved provider", async () => {
    const { cookie, userId } = await signUp("providers-activate@example.com");
    const first = llmProviderConfigSchema.parse(
      (await createProvider(cookie, providerInput())).body,
    );
    const second = llmProviderConfigSchema.parse(
      (
        await createProvider(cookie, {
          name: "离线",
          provider: "fake",
          model: "fake-model",
        })
      ).body,
    );
    expect(first.isActive).toBe(true);
    expect(second.isActive).toBe(false);
    await expect(context.services.llmSettings.resolve(userId)).resolves.toMatchObject({
      model: "mock-model",
    });

    const activateResponse = await fetch(
      `${baseUrl}/api/settings/llm/providers/${second.id}/activate`,
      { method: "POST", headers: { cookie } },
    );
    expect(activateResponse.status).toBe(200);
    expect(llmProviderConfigSchema.parse(await activateResponse.json()).isActive).toBe(true);
    const listed = await listProviders(cookie);
    expect(listed.filter((item) => item.isActive).map((item) => item.id)).toEqual([second.id]);
    await expect(context.services.llmSettings.resolve(userId)).resolves.toMatchObject({
      model: "fake-model",
    });
  });

  it("updates configs, clears keys and maps validation errors", async () => {
    const { cookie } = await signUp("providers-update@example.com");
    const created = llmProviderConfigSchema.parse(
      (await createProvider(cookie, providerInput())).body,
    );

    const renamed = await fetch(`${baseUrl}/api/settings/llm/providers/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "工作", model: "mock-model-2" }),
    });
    expect(renamed.status).toBe(200);
    expect(llmProviderConfigSchema.parse(await renamed.json())).toMatchObject({
      name: "工作",
      model: "mock-model-2",
      hasApiKey: true,
    });

    const clearRequiredKey = await fetch(`${baseUrl}/api/settings/llm/providers/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ apiKey: null }),
    });
    expect(clearRequiredKey.status).toBe(400);
    expect(apiErrorSchema.parse(await clearRequiredKey.json()).code).toBe("bad_request");

    const ollama = llmProviderConfigSchema.parse(
      (
        await createProvider(cookie, {
          name: "本地",
          provider: "ollama",
          model: "llama3",
          apiKey: "sk-ollama-key",
        })
      ).body,
    );
    const clearOptionalKey = await fetch(`${baseUrl}/api/settings/llm/providers/${ollama.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ apiKey: null }),
    });
    expect(clearOptionalKey.status).toBe(200);
    expect(llmProviderConfigSchema.parse(await clearOptionalKey.json()).hasApiKey).toBe(false);

    const duplicate = await createProvider(cookie, providerInput({ name: "工作" }));
    expect(duplicate.status).toBe(400);
    expect(apiErrorSchema.parse(duplicate.body)).toMatchObject({ code: "conflict" });

    const invalidUrl = await createProvider(
      cookie,
      providerInput({ name: "非法", baseUrl: "http://remote.example.com/v1" }),
    );
    expect(invalidUrl.status).toBe(400);
    expect(apiErrorSchema.parse(invalidUrl.body)).toMatchObject({ code: "bad_request" });
  });

  it("falls back to the most recent config after deleting the active one", async () => {
    const { cookie } = await signUp("providers-delete@example.com");
    const first = llmProviderConfigSchema.parse(
      (await createProvider(cookie, providerInput())).body,
    );
    const second = llmProviderConfigSchema.parse(
      (
        await createProvider(cookie, {
          name: "备用",
          provider: "fake",
          model: "fake-model",
        })
      ).body,
    );

    const deleted = await fetch(`${baseUrl}/api/settings/llm/providers/${first.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(deleted.status).toBe(204);
    const listed = await listProviders(cookie);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: second.id, isActive: true });

    const deletedLast = await fetch(`${baseUrl}/api/settings/llm/providers/${second.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(deletedLast.status).toBe(204);
    await expect(listProviders(cookie)).resolves.toEqual([]);
    const settingsResponse = await fetch(`${baseUrl}/api/settings/llm`, { headers: { cookie } });
    expect(llmSettingsSchema.parse(await settingsResponse.json()).source).toBe("server-default");
  });

  it("tests a saved config without persisting it", async () => {
    const { cookie } = await signUp("providers-test@example.com");
    const created = llmProviderConfigSchema.parse(
      (await createProvider(cookie, providerInput())).body,
    );
    const testResponse = await fetch(`${baseUrl}/api/settings/llm/providers/${created.id}/test`, {
      method: "POST",
      headers: { cookie },
    });
    expect(testResponse.status).toBe(200);
    const result = llmSettingsTestResultSchema.parse(await testResponse.json());
    expect(result).toMatchObject({ ok: true, model: "mock-model" });
    expect(requests.at(-1)).toMatchObject({
      authorization: "Bearer sk-integration-key-1234",
      model: "mock-model",
    });

    const listed = await listProviders(cookie);
    expect(listed[0]?.updatedAt).toBe(created.updatedAt);
  });

  it("returns not found for unknown or foreign configs", async () => {
    const owner = await signUp("providers-owner@example.com");
    const stranger = await signUp("providers-stranger@example.com");
    const created = llmProviderConfigSchema.parse(
      (await createProvider(owner.cookie, providerInput())).body,
    );
    const unknownId = "00000000-0000-4000-8000-000000000000";

    for (const configId of [created.id, unknownId]) {
      const path = `/api/settings/llm/providers/${configId}`;
      await expectProviderNotFound(stranger.cookie, "PATCH", path, { name: "劫持" });
      await expectProviderNotFound(stranger.cookie, "DELETE", path);
      await expectProviderNotFound(stranger.cookie, "POST", `${path}/activate`);
      await expectProviderNotFound(stranger.cookie, "POST", `${path}/test`);
    }

    await expect(listProviders(stranger.cookie)).resolves.toEqual([]);
    const sameName = await createProvider(stranger.cookie, providerInput());
    expect(sameName.status).toBe(201);
  });

  it("keeps the legacy single-config API working through the active config", async () => {
    const { cookie, userId } = await signUp("providers-legacy@example.com");
    const saved = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "legacy-model",
        apiKey: "sk-legacy-key",
      }),
    });
    expect(saved.status).toBe(200);
    const settings = llmSettingsSchema.parse(await saved.json());
    expect(settings).toMatchObject({ source: "user", model: "legacy-model", hasApiKey: true });
    await expect(context.services.llmSettings.resolve(userId)).resolves.toMatchObject({
      model: "legacy-model",
    });

    const stored = await context.database.pool.query<{
      name: string;
      is_active: boolean;
    }>("select name, is_active from llm_provider_configs");
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]).toMatchObject({ name: "默认配置", is_active: true });

    const updated = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        provider: "openai-compatible",
        baseUrl: mockBaseUrl,
        model: "legacy-model-2",
        apiKey: "sk-legacy-key",
      }),
    });
    expect(updated.status).toBe(200);
    const configs = await listProviders(cookie);
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatchObject({ name: "默认配置", model: "legacy-model-2", isActive: true });

    const cleared = await fetch(`${baseUrl}/api/settings/llm`, {
      method: "DELETE",
      headers: { cookie },
    });
    expect(cleared.status).toBe(204);
    await expect(listProviders(cookie)).resolves.toEqual([]);
    const fallback = await fetch(`${baseUrl}/api/settings/llm`, { headers: { cookie } });
    expect(llmSettingsSchema.parse(await fallback.json()).source).toBe("server-default");
  });
});
