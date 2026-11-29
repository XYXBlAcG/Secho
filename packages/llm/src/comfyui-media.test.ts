import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createComfyUiMediaProvider } from "./comfyui-media.ts";

const TOKEN = "comfy-secret-token-1234";

const workflow: Record<string, unknown> = {
  "3": { class_type: "KSampler", inputs: { seed: 1, steps: 24 } },
  "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sdxl.safetensors" } },
  "5": { class_type: "EmptyLatentImage", inputs: { width: 512, height: 512 } },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "旧提示词" } },
  "7": { class_type: "CLIPTextEncode", inputs: { text: "" } },
};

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

const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function readUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function createFetchQueue(
  handlers: Array<(url: string, init: RequestInit | undefined) => Response>,
): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let index = 0;
  const fetchImpl = (async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ): Promise<Response> => {
    const url = readUrl(input);
    calls.push({ url, init });
    const handler = handlers[index];
    index += 1;
    if (!handler) throw new Error(`unexpected fetch: ${url}`);
    return handler(url, init);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function generateRequest(patch: Record<string, unknown> = {}) {
  return {
    workflow,
    mapping,
    baseUrl: "http://comfy.local:8188",
    apiKey: TOKEN,
    prompt: "少女站在海边",
    negativePrompt: "崩坏",
    seed: 123456,
    width: 832,
    height: 1216,
    timeoutMs: 5_000,
    ...patch,
  };
}

describe("createComfyUiMediaProvider testConnection", () => {
  const server: Server = createServer((request, response) => {
    const authorization = request.headers.authorization ?? null;
    if (request.url === "/system_stats") {
      if (authorization !== `Bearer ${TOKEN}`) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ system: { os: "windows" }, devices: [{ name: "cuda" }] }));
      return;
    }
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found");
  });
  let baseUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it("connects to a ComfyUI server with a bearer token", async () => {
    const provider = createComfyUiMediaProvider();
    await expect(provider.testConnection({ baseUrl, apiKey: TOKEN })).resolves.toMatchObject({
      ok: true,
      message: "ComfyUI 连接成功",
    });
  });

  it("reports authentication failures without leaking the token", async () => {
    const provider = createComfyUiMediaProvider();
    const result = await provider.testConnection({ baseUrl, apiKey: "wrong-token" });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("鉴权");
    expect(result.message).not.toContain("wrong-token");
    expect(result.message).not.toContain(TOKEN);
  });

  it("reports unreachable hosts", async () => {
    const provider = createComfyUiMediaProvider();
    const result = await provider.testConnection({
      baseUrl: "http://127.0.0.1:1",
      apiKey: null,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("无法连接");
  });

  it("reports non JSON system stats", async () => {
    const { fetchImpl } = createFetchQueue([() => new Response("<html></html>")]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl });
    const result = await provider.testConnection({ baseUrl: "http://comfy.local", apiKey: null });
    expect(result).toMatchObject({ ok: false, message: "ComfyUI 返回的不是 JSON 响应" });
  });

  it("rejects JSON without system or devices", async () => {
    const { fetchImpl } = createFetchQueue([() => jsonResponse({ detail: "unknown" })]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl });
    const result = await provider.testConnection({ baseUrl: "http://comfy.local", apiKey: null });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("system/devices");
  });

  it("maps missing endpoints to a base url hint", async () => {
    const { fetchImpl } = createFetchQueue([() => jsonResponse({}, 404)]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl });
    const result = await provider.testConnection({ baseUrl: "http://comfy.local", apiKey: null });
    expect(result.message).toContain("404");
  });
});

describe("createComfyUiMediaProvider generate", () => {
  it("submits the mapped workflow, polls history and downloads the image", async () => {
    const { fetchImpl, calls } = createFetchQueue([
      () => jsonResponse({ prompt_id: "prompt-1" }),
      () => jsonResponse({}),
      () =>
        jsonResponse({
          "prompt-1": {
            outputs: {
              "9": { images: [{ filename: "secho_0001.png", subfolder: "", type: "output" }] },
            },
          },
        }),
      () => new Response(pngBytes, { headers: { "content-type": "image/png" } }),
    ]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    const result = await provider.generate(generateRequest());
    expect(result.mediaType).toBe("image/png");
    expect(result.seed).toBe(123456);
    expect([...result.bytes]).toEqual([...pngBytes]);

    expect(calls.map((call) => call.url)).toEqual([
      "http://comfy.local:8188/prompt",
      "http://comfy.local:8188/history/prompt-1",
      "http://comfy.local:8188/history/prompt-1",
      "http://comfy.local:8188/view?filename=secho_0001.png&subfolder=&type=output",
    ]);
    const body = calls[0]?.init?.body;
    if (typeof body !== "string") throw new Error("缺少提交的请求体");
    const submitted = JSON.parse(body) as {
      prompt: Record<string, { inputs: Record<string, unknown> }>;
      client_id: string;
    };
    expect(submitted.prompt["6"]?.inputs.text).toBe("少女站在海边");
    expect(submitted.prompt["7"]?.inputs.text).toBe("崩坏");
    expect(submitted.prompt["3"]?.inputs.seed).toBe(123456);
    expect(submitted.prompt["5"]?.inputs.width).toBe(832);
    expect(submitted.prompt["5"]?.inputs.height).toBe(1216);
    expect(typeof submitted.client_id).toBe("string");
    expect(submitted.client_id.length).toBeGreaterThan(0);
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("content-type")).toBe("application/json");
  });

  it("keeps the original workflow template immutable", async () => {
    const { fetchImpl } = createFetchQueue([
      () => jsonResponse({ prompt_id: "prompt-2" }),
      () =>
        jsonResponse({
          "prompt-2": {
            outputs: { "9": { images: [{ filename: "a.png", subfolder: "s", type: "temp" }] } },
          },
        }),
      () => new Response(pngBytes, { headers: { "content-type": "image/png" } }),
    ]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    const request = generateRequest();
    await provider.generate(request);
    expect((workflow["6"] as { inputs: { text: string } }).inputs.text).toBe("旧提示词");
  });

  it("maps failed history responses", async () => {
    const { fetchImpl } = createFetchQueue([
      () => jsonResponse({ prompt_id: "prompt-3" }),
      () => jsonResponse({ error: "boom" }, 500),
    ]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    await expect(provider.generate(generateRequest())).rejects.toThrow("HTTP 500");
  });

  it("times out when history never completes", async () => {
    const fetchImpl = (async (input: Parameters<typeof fetch>[0]): Promise<Response> =>
      readUrl(input).endsWith("/prompt")
        ? jsonResponse({ prompt_id: "prompt-4" })
        : jsonResponse({})) as typeof fetch;
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    await expect(provider.generate(generateRequest({ timeoutMs: 20 }))).rejects.toThrow(
      "ComfyUI 生成超时",
    );
  });

  it("maps non JSON history payloads", async () => {
    const { fetchImpl } = createFetchQueue([
      () => jsonResponse({ prompt_id: "prompt-5" }),
      () => new Response("<html></html>"),
    ]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    await expect(provider.generate(generateRequest())).rejects.toThrow("不是 JSON");
  });

  it("maps non image outputs", async () => {
    const { fetchImpl } = createFetchQueue([
      () => jsonResponse({ prompt_id: "prompt-6" }),
      () =>
        jsonResponse({
          "prompt-6": {
            outputs: { "9": { images: [{ filename: "a.png", subfolder: "", type: "output" }] } },
          },
        }),
      () => new Response("<html></html>", { headers: { "content-type": "text/html" } }),
    ]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    await expect(provider.generate(generateRequest())).rejects.toThrow("不是图片");
  });

  it("maps empty images", async () => {
    const { fetchImpl } = createFetchQueue([
      () => jsonResponse({ prompt_id: "prompt-7" }),
      () =>
        jsonResponse({
          "prompt-7": {
            outputs: { "9": { images: [{ filename: "a.png", subfolder: "", type: "output" }] } },
          },
        }),
      () => new Response(new Uint8Array(), { headers: { "content-type": "image/png" } }),
    ]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    await expect(provider.generate(generateRequest())).rejects.toThrow("为空");
  });

  it("fails when the mapped workflow is missing nodes", async () => {
    const provider = createComfyUiMediaProvider({
      fetch: createFetchQueue([]).fetchImpl,
    });
    await expect(provider.generate(generateRequest({ workflow: { "3": {} } }))).rejects.toThrow(
      "工作流缺少节点 6",
    );
  });

  it("maps unauthorized submissions without leaking the token", async () => {
    const { fetchImpl } = createFetchQueue([() => jsonResponse({ error: "unauthorized" }, 401)]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    const failure = await provider.generate(generateRequest()).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("鉴权");
    expect((failure as Error).message).not.toContain(TOKEN);
  });

  it("reports cancellation through an external signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const { fetchImpl } = createFetchQueue([
      () => {
        throw Object.assign(new Error("aborted"), { name: "AbortError" });
      },
    ]);
    const provider = createComfyUiMediaProvider({ fetch: fetchImpl, pollIntervalMs: 1 });
    await expect(provider.generate(generateRequest({ signal: controller.signal }))).rejects.toThrow(
      "已取消",
    );
  });
});
