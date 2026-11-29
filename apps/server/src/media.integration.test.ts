import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "@secho/config";
import {
  apiErrorSchema,
  characterSchema,
  characterVisualProfileSchema,
  generatedImageSchema,
  mediaProviderConfigListSchema,
  mediaProviderConfigSchema,
  mediaProviderTestResultSchema,
  referenceImageListSchema,
  referenceImageSchema,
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
  WEB_ORIGINS: "http://127.0.0.1:3000,http://localhost:5173",
  LLM_PROVIDER: "fake",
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
  "3": { class_type: "KSampler", inputs: { seed: 1, steps: 24 } },
  "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sdxl.safetensors" } },
  "5": { class_type: "EmptyLatentImage", inputs: { width: 512, height: 512 } },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "" } },
  "7": { class_type: "CLIPTextEncode", inputs: { text: "" } },
};

let app: FastifyInstance;
let context: AppContext;
let baseUrl = "";

type ComfyMode = "ok" | "unauthorized" | "server_error";
let comfyMode: ComfyMode = "ok";
let comfyBaseUrl = "";
let imageBytes: Buffer;
const submissions: Array<{
  prompt: Record<string, { inputs: Record<string, unknown> }>;
  clientId: string;
  authorization: string | null;
}> = [];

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
  if (comfyMode === "unauthorized") {
    sendJson(response, { error: "unauthorized" }, 401);
    return;
  }
  if (comfyMode === "server_error") {
    sendJson(response, { error: "boom" }, 500);
    return;
  }
  if (url.pathname === "/system_stats") {
    sendJson(response, { system: { os: "windows" }, devices: [{ name: "cuda", vram_total: 1 }] });
    return;
  }
  if (url.pathname === "/prompt" && request.method === "POST") {
    void readBody(request).then((raw) => {
      const parsed = JSON.parse(raw) as {
        prompt: Record<string, { inputs: Record<string, unknown> }>;
        client_id: string;
      };
      submissions.push({
        prompt: parsed.prompt,
        clientId: parsed.client_id,
        authorization: request.headers.authorization ?? null,
      });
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

beforeAll(async () => {
  imageBytes = await sharp({
    create: { width: 64, height: 96, channels: 4, background: { r: 210, g: 120, b: 60, alpha: 1 } },
  })
    .png()
    .toBuffer();
  context = createAppContext(config);
  app = await buildApp({ config, context });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("无法获取测试服务端口");
  baseUrl = `http://127.0.0.1:${address.port}`;
  await new Promise<void>((resolve) => comfyServer.listen(0, "127.0.0.1", resolve));
  const comfyAddress = comfyServer.address() as AddressInfo;
  comfyBaseUrl = `http://127.0.0.1:${comfyAddress.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    comfyServer.close((error) => (error ? reject(error) : resolve())),
  );
  await app.close();
  await context.close();
});

beforeEach(async () => {
  await context.database.pool.query("truncate users cascade");
  comfyMode = "ok";
  submissions.length = 0;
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

async function createCharacter(cookie: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/characters`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      name: "小满",
      core: {
        description: "银发红瞳的少女，穿白色连衣裙。",
        personality: "安静，说话很轻。",
      },
    }),
  });
  expect(response.status).toBe(201);
  return characterSchema.parse(await response.json()).id;
}

function providerInput(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "家用 ComfyUI",
    baseUrl: comfyBaseUrl,
    apiKey: "comfy-token-9999",
    workflow,
    mapping,
    ...patch,
  };
}

async function createProvider(
  cookie: string,
  patch: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const response = await fetch(`${baseUrl}/api/settings/media/providers`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(providerInput(patch)),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Record<string, unknown>;
}

async function requestJson(
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      cookie,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text.length === 0 ? null : JSON.parse(text) };
}

describe("media provider API", () => {
  it("creates a provider, encrypts its key and lists it with the workflow", async () => {
    const cookie = await signUp("media-provider@example.com");
    await expect(
      requestJson(cookie, "GET", "/api/settings/media/providers"),
    ).resolves.toMatchObject({ status: 200, body: [] });
    const created = await createProvider(cookie);
    const parsed = mediaProviderConfigSchema.parse(created);
    expect(parsed).toMatchObject({
      name: "家用 ComfyUI",
      kind: "comfyui",
      baseUrl: comfyBaseUrl,
      hasApiKey: true,
      apiKeyHint: "…9999",
      isActive: true,
      workflow,
      mapping,
    });
    expect(JSON.stringify(created)).not.toContain("comfy-token-9999");
    const listed = mediaProviderConfigListSchema.parse(
      (await requestJson(cookie, "GET", "/api/settings/media/providers")).body,
    );
    expect(listed.map((item) => item.id)).toEqual([parsed.id]);
  });

  it("updates, activates, tests and deletes providers", async () => {
    const cookie = await signUp("media-provider-lifecycle@example.com");
    const first = mediaProviderConfigSchema.parse(await createProvider(cookie));
    const second = mediaProviderConfigSchema.parse(await createProvider(cookie, { name: "备用" }));
    expect(first.isActive).toBe(true);
    expect(second.isActive).toBe(false);

    const updated = await requestJson(
      cookie,
      "PATCH",
      `/api/settings/media/providers/${first.id}`,
      { name: "工作", workflow: { "10": { class_type: "SaveImage" } }, apiKey: null },
    );
    expect(updated.status).toBe(200);
    expect(mediaProviderConfigSchema.parse(updated.body)).toMatchObject({
      name: "工作",
      hasApiKey: false,
      apiKeyHint: null,
      workflow: { "10": { class_type: "SaveImage" } },
    });

    const activated = await requestJson(
      cookie,
      "POST",
      `/api/settings/media/providers/${second.id}/activate`,
    );
    expect(activated.status).toBe(200);
    expect(mediaProviderConfigSchema.parse(activated.body).isActive).toBe(true);
    const listed = mediaProviderConfigListSchema.parse(
      (await requestJson(cookie, "GET", "/api/settings/media/providers")).body,
    );
    expect(listed.filter((item) => item.isActive).map((item) => item.id)).toEqual([second.id]);

    const tested = await requestJson(
      cookie,
      "POST",
      `/api/settings/media/providers/${second.id}/test`,
    );
    expect(tested.status).toBe(200);
    await expect(
      Promise.resolve(mediaProviderTestResultSchema.parse(tested.body)),
    ).resolves.toMatchObject({ ok: true });

    comfyMode = "unauthorized";
    const unauthorized = await requestJson(
      cookie,
      "POST",
      `/api/settings/media/providers/${second.id}/test`,
    );
    expect(mediaProviderTestResultSchema.parse(unauthorized.body)).toMatchObject({ ok: false });

    comfyMode = "ok";
    const deleted = await requestJson(
      cookie,
      "DELETE",
      `/api/settings/media/providers/${first.id}`,
    );
    expect(deleted.status).toBe(204);
    await expect(
      requestJson(cookie, "GET", "/api/settings/media/providers"),
    ).resolves.toMatchObject({ status: 200, body: [{ id: second.id, isActive: true }] });
  });

  it("validates provider input", async () => {
    const cookie = await signUp("media-provider-invalid@example.com");
    await createProvider(cookie);
    const duplicate = await requestJson(cookie, "POST", "/api/settings/media/providers", {
      ...providerInput(),
      name: "家用 ComfyUI",
    });
    expect(duplicate.status).toBe(400);
    expect(apiErrorSchema.parse(duplicate.body).code).toBe("conflict");
    for (const patch of [
      { name: "ftp", baseUrl: "ftp://comfy.local:8188" },
      { name: "empty-workflow", workflow: {} },
      { name: "bad-mapping", mapping: { promptNodeId: "6" } },
    ]) {
      const response = await requestJson(cookie, "POST", "/api/settings/media/providers", {
        ...providerInput(),
        ...patch,
      });
      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body).code).toBe("bad_request");
    }
  });

  it("hides providers of other users", async () => {
    const owner = await signUp("media-provider-owner@example.com");
    const stranger = await signUp("media-provider-stranger@example.com");
    const created = mediaProviderConfigSchema.parse(await createProvider(owner));
    const path = `/api/settings/media/providers/${created.id}`;
    for (const [method, target] of [
      ["PATCH", path],
      ["DELETE", path],
      ["POST", `${path}/activate`],
      ["POST", `${path}/test`],
    ] as const) {
      const response = await requestJson(
        stranger,
        method,
        target,
        method === "PATCH" ? { name: "劫持" } : undefined,
      );
      expect(response.status).toBe(404);
      expect(apiErrorSchema.parse(response.body).code).toBe("not_found");
    }
    await expect(
      requestJson(stranger, "GET", "/api/settings/media/providers"),
    ).resolves.toMatchObject({ status: 200, body: [] });
  });
});

describe("character visual profile and reference images API", () => {
  it("returns defaults and persists visual profile fields", async () => {
    const cookie = await signUp("media-profile@example.com");
    const characterId = await createCharacter(cookie);
    const empty = characterVisualProfileSchema.parse(
      (await requestJson(cookie, "GET", `/api/characters/${characterId}/visual-profile`)).body,
    );
    expect(empty).toEqual({
      characterId,
      appearancePrompt: "",
      style: "",
      negativePrompt: "",
      seedLock: null,
      providerId: null,
      updatedAt: null,
    });

    const provider = mediaProviderConfigSchema.parse(await createProvider(cookie));
    const updated = await requestJson(
      cookie,
      "PUT",
      `/api/characters/${characterId}/visual-profile`,
      {
        appearancePrompt: "银发红瞳，白色连衣裙",
        style: "anime",
        negativePrompt: "崩坏，多手",
        seedLock: 4242,
        providerId: provider.id,
      },
    );
    expect(updated.status).toBe(200);
    expect(characterVisualProfileSchema.parse(updated.body)).toMatchObject({
      characterId,
      appearancePrompt: "银发红瞳，白色连衣裙",
      style: "anime",
      negativePrompt: "崩坏，多手",
      seedLock: 4242,
      providerId: provider.id,
    });
    const partial = await requestJson(
      cookie,
      "PUT",
      `/api/characters/${characterId}/visual-profile`,
      { style: "soft light", seedLock: null },
    );
    expect(characterVisualProfileSchema.parse(partial.body)).toMatchObject({
      appearancePrompt: "银发红瞳，白色连衣裙",
      style: "soft light",
      seedLock: null,
    });
  });

  it("uploads, lists, serves and deletes reference images", async () => {
    const cookie = await signUp("media-reference@example.com");
    const characterId = await createCharacter(cookie);
    const uploaded = await fetch(`${baseUrl}/api/characters/${characterId}/reference-images`, {
      method: "POST",
      headers: { "content-type": "image/png", cookie },
      body: new Uint8Array(imageBytes),
    });
    expect(uploaded.status).toBe(201);
    const image = referenceImageSchema.parse(await uploaded.json());
    expect(image).toMatchObject({ mediaType: "image/png", width: 64, height: 96 });

    const duplicate = await fetch(`${baseUrl}/api/characters/${characterId}/reference-images`, {
      method: "POST",
      headers: { "content-type": "image/png", cookie },
      body: new Uint8Array(imageBytes),
    });
    expect(duplicate.status).toBe(201);
    expect(referenceImageSchema.parse(await duplicate.json()).id).toBe(image.id);

    const listed = referenceImageListSchema.parse(
      (await requestJson(cookie, "GET", `/api/characters/${characterId}/reference-images`)).body,
    );
    expect(listed).toEqual([image]);

    const downloaded = await fetch(
      `${baseUrl}/api/characters/${characterId}/reference-images/${image.id}`,
      { headers: { cookie } },
    );
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get("content-type")).toContain("image/png");
    expect((await downloaded.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const deleted = await fetch(
      `${baseUrl}/api/characters/${characterId}/reference-images/${image.id}`,
      { method: "DELETE", headers: { cookie } },
    );
    expect(deleted.status).toBe(204);
    const missing = await fetch(
      `${baseUrl}/api/characters/${characterId}/reference-images/${image.id}`,
      { headers: { cookie } },
    );
    expect(missing.status).toBe(404);
  });

  it("rejects non image uploads", async () => {
    const cookie = await signUp("media-reference-invalid@example.com");
    const characterId = await createCharacter(cookie);
    const response = await fetch(`${baseUrl}/api/characters/${characterId}/reference-images`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ data: "nope" }),
    });
    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(await response.json()).code).toBe("bad_request");
  });

  it("keeps profiles and reference images private to their owner", async () => {
    const owner = await signUp("media-visual-owner@example.com");
    const stranger = await signUp("media-visual-stranger@example.com");
    const characterId = await createCharacter(owner);
    const uploaded = referenceImageSchema.parse(
      await (
        await fetch(`${baseUrl}/api/characters/${characterId}/reference-images`, {
          method: "POST",
          headers: { "content-type": "image/png", cookie: owner },
          body: new Uint8Array(imageBytes),
        })
      ).json(),
    );
    for (const [method, target] of [
      ["GET", `/api/characters/${characterId}/visual-profile`],
      ["GET", `/api/characters/${characterId}/reference-images`],
      ["GET", `/api/characters/${characterId}/reference-images/${uploaded.id}`],
      ["POST", `/api/characters/${characterId}/reference-images`],
    ] as const) {
      const response = await fetch(`${baseUrl}${target}`, {
        method,
        headers: {
          cookie: stranger,
          ...(method === "POST" ? { "content-type": "image/png" } : {}),
        },
        ...(method === "POST" ? { body: new Uint8Array(imageBytes) } : {}),
      });
      expect(response.status).toBe(404);
    }
  });
});

describe("media image generation API", () => {
  it("generates an image through the configured ComfyUI provider and serves it", async () => {
    const cookie = await signUp("media-generate@example.com");
    const characterId = await createCharacter(cookie);
    await createProvider(cookie);

    const generated = await requestJson(
      cookie,
      "POST",
      `/api/characters/${characterId}/media-images`,
      { scene: "海边的傍晚", style: "anime" },
    );
    expect(generated.status).toBe(201);
    const image = generatedImageSchema.parse(generated.body);
    expect(image).toMatchObject({ characterId, mediaType: "image/png", width: 64, height: 96 });

    expect(submissions).toHaveLength(1);
    const submission = submissions[0];
    expect(submission?.authorization).toBe("Bearer comfy-token-9999");
    expect(submission?.prompt["6"]?.inputs.text).toContain("银发红瞳的少女");
    expect(submission?.prompt["6"]?.inputs.text).toContain("场景：海边的傍晚");
    expect(submission?.prompt["6"]?.inputs.text).toContain("anime");
    expect(submission?.prompt["7"]?.inputs.text).toBe("");
    expect(typeof submission?.prompt["3"]?.inputs.seed).toBe("number");
    expect(submission?.prompt["5"]?.inputs.width).toBe(832);
    expect(submission?.prompt["5"]?.inputs.height).toBe(1216);

    const downloaded = await fetch(`${baseUrl}/api/media/${image.id}`, { headers: { cookie } });
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get("content-type")).toContain("image/png");
    const body = new Uint8Array(await downloaded.arrayBuffer());
    expect(body.byteLength).toBeGreaterThan(0);
    expect(body.subarray(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  });

  it("uses the visual profile prompt, negative prompt and seed lock", async () => {
    const cookie = await signUp("media-generate-profile@example.com");
    const characterId = await createCharacter(cookie);
    await createProvider(cookie);
    await requestJson(cookie, "PUT", `/api/characters/${characterId}/visual-profile`, {
      appearancePrompt: "银发红瞳，白色连衣裙",
      style: "soft light",
      negativePrompt: "崩坏，多手",
      seedLock: 777,
    });
    const generated = await requestJson(
      cookie,
      "POST",
      `/api/characters/${characterId}/media-images`,
      { scene: "教室", style: "film" },
    );
    expect(generated.status).toBe(201);
    const submission = submissions[0];
    expect(submission?.prompt["6"]?.inputs.text).toBe(
      "银发红瞳，白色连衣裙，soft light，film，场景：教室",
    );
    expect(submission?.prompt["7"]?.inputs.text).toBe("崩坏，多手");
    expect(submission?.prompt["3"]?.inputs.seed).toBe(777);
  });

  it("requires a configured provider and character ownership", async () => {
    const cookie = await signUp("media-generate-missing@example.com");
    const stranger = await signUp("media-generate-stranger@example.com");
    const characterId = await createCharacter(cookie);
    const missing = await requestJson(
      cookie,
      "POST",
      `/api/characters/${characterId}/media-images`,
      {},
    );
    expect(missing.status).toBe(400);
    const missingError = apiErrorSchema.parse(missing.body);
    expect(missingError.code).toBe("bad_request");
    expect(missingError.message).toContain("未配置媒体 Provider");
    const foreign = await requestJson(
      stranger,
      "POST",
      `/api/characters/${characterId}/media-images`,
      {},
    );
    expect(foreign.status).toBe(404);
  });

  it("maps ComfyUI failures to 502 and keeps assets private", async () => {
    const cookie = await signUp("media-generate-fail@example.com");
    const stranger = await signUp("media-generate-private@example.com");
    const characterId = await createCharacter(cookie);
    await createProvider(cookie);
    comfyMode = "server_error";
    const failed = await requestJson(
      cookie,
      "POST",
      `/api/characters/${characterId}/media-images`,
      {},
    );
    expect(failed.status).toBe(502);
    expect(apiErrorSchema.parse(failed.body).code).toBe("bad_gateway");

    comfyMode = "ok";
    const generated = await requestJson(
      cookie,
      "POST",
      `/api/characters/${characterId}/media-images`,
      {},
    );
    const image = generatedImageSchema.parse(generated.body);
    await expect(requestJson(stranger, "GET", `/api/media/${image.id}`)).resolves.toMatchObject({
      status: 404,
    });
    await expect(
      requestJson(cookie, "GET", "/api/media/00000000-0000-4000-8000-000000000000"),
    ).resolves.toMatchObject({ status: 404 });
  });
});
