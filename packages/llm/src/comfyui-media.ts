import { randomUUID } from "node:crypto";
import type {
  MediaImageGenerationRequest,
  MediaImageGenerationResult,
  MediaImageProvider,
  MediaImageProviderConnectionInput,
  MediaImageProviderTestResult,
} from "@secho/core";

const DEFAULT_POLL_INTERVAL_MS = 1_000;
const TEST_CONNECTION_TIMEOUT_MS = 15_000;

export interface ComfyUiMediaProviderOptions {
  fetch?: typeof fetch;
  pollIntervalMs?: number;
}

interface ImageReference {
  filename: string;
  subfolder: string;
  type: string;
}

interface DownloadedImage {
  bytes: Uint8Array;
  mediaType: string;
}

type JsonRead = { ok: true; value: unknown } | { ok: false };

export function createComfyUiMediaProvider(
  options: ComfyUiMediaProviderOptions = {},
): MediaImageProvider {
  const fetchImpl = options.fetch ?? fetch;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  return {
    async testConnection(
      input: MediaImageProviderConnectionInput,
    ): Promise<MediaImageProviderTestResult> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TEST_CONNECTION_TIMEOUT_MS);
      try {
        const response = await fetchImpl(`${trimBaseUrl(input.baseUrl)}/system_stats`, {
          method: "GET",
          headers: authHeaders(input.apiKey),
          signal: controller.signal,
          redirect: "error",
        });
        if (response.status === 401 || response.status === 403)
          return { ok: false, message: "ComfyUI 鉴权失败，请检查 Bearer Token" };
        if (response.status === 404)
          return { ok: false, message: "ComfyUI 接口不存在（404），请检查 Base URL" };
        if (!response.ok) return { ok: false, message: `ComfyUI 返回 HTTP ${response.status}` };
        const parsed = await readJson(response);
        if (!parsed.ok) return { ok: false, message: "ComfyUI 返回的不是 JSON 响应" };
        if (!hasSystemStats(parsed.value))
          return { ok: false, message: "ComfyUI 响应缺少 system/devices 字段" };
        return { ok: true, message: "ComfyUI 连接成功" };
      } catch (error) {
        if (isAbortError(error)) return { ok: false, message: "连接 ComfyUI 超时" };
        return { ok: false, message: "无法连接 ComfyUI，请检查地址与网络" };
      } finally {
        clearTimeout(timer);
      }
    },

    async generate(request: MediaImageGenerationRequest): Promise<MediaImageGenerationResult> {
      const baseUrl = trimBaseUrl(request.baseUrl);
      const workflow = buildWorkflow(request);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), request.timeoutMs);
      const onExternalAbort = (): void => controller.abort();
      request.signal?.addEventListener("abort", onExternalAbort);
      try {
        const promptId = await submitPrompt({
          fetchImpl,
          baseUrl,
          apiKey: request.apiKey,
          workflow,
          clientId: randomUUID(),
          signal: controller.signal,
        });
        const entry = await waitForHistory({
          fetchImpl,
          baseUrl,
          apiKey: request.apiKey,
          promptId,
          signal: controller.signal,
          intervalMs: pollIntervalMs,
        });
        const reference = extractImageReference(entry);
        const image = await downloadImage({
          fetchImpl,
          baseUrl,
          apiKey: request.apiKey,
          reference,
          signal: controller.signal,
        });
        return { bytes: image.bytes, mediaType: image.mediaType, seed: request.seed };
      } catch (error) {
        if (request.signal?.aborted) throw new Error("图片生成已取消", { cause: error });
        if (isAbortError(error)) throw new Error("ComfyUI 生成超时", { cause: error });
        throw error;
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function authHeaders(apiKey: string | null): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey !== null && apiKey.length > 0) headers.authorization = `Bearer ${apiKey}`;
  return headers;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

function hasSystemStats(value: unknown): boolean {
  return isRecord(value) && ("system" in value || "devices" in value);
}

async function readJson(response: Response): Promise<JsonRead> {
  try {
    return { ok: true, value: await response.json() };
  } catch {
    return { ok: false };
  }
}

function httpFailureMessage(status: number, detail: unknown): string {
  if (isRecord(detail) && isRecord(detail.error) && typeof detail.error.message === "string")
    return `ComfyUI 请求失败：${detail.error.message.slice(0, 200)}`;
  return `ComfyUI 请求失败（HTTP ${status}）`;
}

function buildWorkflow(request: MediaImageGenerationRequest): Record<string, unknown> {
  const workflow = structuredClone(request.workflow);
  setNodeInput(workflow, request.mapping.promptNodeId, request.mapping.promptInput, request.prompt);
  setNodeInput(
    workflow,
    request.mapping.negativeNodeId,
    request.mapping.negativeInput,
    request.negativePrompt,
  );
  setNodeInput(workflow, request.mapping.seedNodeId, request.mapping.seedInput, request.seed);
  setNodeInput(workflow, request.mapping.widthNodeId, request.mapping.widthInput, request.width);
  setNodeInput(workflow, request.mapping.heightNodeId, request.mapping.heightInput, request.height);
  return workflow;
}

function setNodeInput(
  workflow: Record<string, unknown>,
  nodeId: string,
  inputName: string,
  value: string | number,
): void {
  const node = workflow[nodeId];
  if (!isRecord(node)) throw new Error(`工作流缺少节点 ${nodeId}`);
  const inputs = node.inputs;
  if (!isRecord(inputs)) throw new Error(`工作流节点 ${nodeId} 缺少 inputs`);
  inputs[inputName] = value;
}

async function submitPrompt(input: {
  fetchImpl: typeof fetch;
  baseUrl: string;
  apiKey: string | null;
  workflow: Record<string, unknown>;
  clientId: string;
  signal: AbortSignal;
}): Promise<string> {
  const response = await input.fetchImpl(`${input.baseUrl}/prompt`, {
    method: "POST",
    headers: { ...authHeaders(input.apiKey), "content-type": "application/json" },
    body: JSON.stringify({ prompt: input.workflow, client_id: input.clientId }),
    signal: input.signal,
    redirect: "error",
  });
  const parsed = await readJson(response);
  if (response.status === 401 || response.status === 403)
    throw new Error("ComfyUI 鉴权失败，请检查 Bearer Token");
  if (response.status === 404) throw new Error("ComfyUI /prompt 接口不存在（404）");
  if (!response.ok)
    throw new Error(httpFailureMessage(response.status, parsed.ok ? parsed.value : null));
  if (!parsed.ok) throw new Error("ComfyUI 返回的不是 JSON 响应");
  const promptId = extractPromptId(parsed.value);
  if (promptId === null) throw new Error("ComfyUI 未返回 prompt_id");
  return promptId;
}

function extractPromptId(value: unknown): string | null {
  if (!isRecord(value) || typeof value.prompt_id !== "string") return null;
  const promptId = value.prompt_id.trim();
  return promptId.length > 0 ? promptId : null;
}

async function waitForHistory(input: {
  fetchImpl: typeof fetch;
  baseUrl: string;
  apiKey: string | null;
  promptId: string;
  signal: AbortSignal;
  intervalMs: number;
}): Promise<Record<string, unknown>> {
  for (;;) {
    const response = await input.fetchImpl(
      `${input.baseUrl}/history/${encodeURIComponent(input.promptId)}`,
      {
        method: "GET",
        headers: authHeaders(input.apiKey),
        signal: input.signal,
        redirect: "error",
      },
    );
    if (response.status === 401 || response.status === 403)
      throw new Error("ComfyUI 鉴权失败，请检查 Bearer Token");
    if (!response.ok) throw new Error(`ComfyUI 查询任务失败（HTTP ${response.status}）`);
    const parsed = await readJson(response);
    if (!parsed.ok) throw new Error("ComfyUI 返回的不是 JSON 响应");
    const entry = extractHistoryEntry(parsed.value, input.promptId);
    if (entry !== null) return entry;
    await sleep(input.intervalMs, input.signal);
  }
}

function extractHistoryEntry(value: unknown, promptId: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const entry = value[promptId];
  return isRecord(entry) && Object.keys(entry).length > 0 ? entry : null;
}

function extractImageReference(entry: Record<string, unknown>): ImageReference {
  const outputs = entry.outputs;
  if (!isRecord(outputs)) throw new Error("ComfyUI 未返回输出结果");
  for (const output of Object.values(outputs)) {
    if (!isRecord(output) || !Array.isArray(output.images)) continue;
    for (const image of output.images) {
      if (!isRecord(image) || typeof image.filename !== "string") continue;
      return {
        filename: image.filename,
        subfolder: typeof image.subfolder === "string" ? image.subfolder : "",
        type: typeof image.type === "string" ? image.type : "output",
      };
    }
  }
  throw new Error("ComfyUI 输出中没有图片");
}

async function downloadImage(input: {
  fetchImpl: typeof fetch;
  baseUrl: string;
  apiKey: string | null;
  reference: ImageReference;
  signal: AbortSignal;
}): Promise<DownloadedImage> {
  const query = new URLSearchParams({
    filename: input.reference.filename,
    subfolder: input.reference.subfolder,
    type: input.reference.type,
  });
  const response = await input.fetchImpl(`${input.baseUrl}/view?${query.toString()}`, {
    method: "GET",
    headers: authHeaders(input.apiKey),
    signal: input.signal,
    redirect: "error",
  });
  if (response.status === 401 || response.status === 403)
    throw new Error("ComfyUI 鉴权失败，请检查 Bearer Token");
  if (!response.ok) throw new Error(`ComfyUI 下载图片失败（HTTP ${response.status}）`);
  const mediaType = (response.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (mediaType === undefined || !mediaType.startsWith("image/"))
    throw new Error("ComfyUI 返回的不是图片");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) throw new Error("ComfyUI 返回的图片为空");
  return { bytes, mediaType };
}

function sleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function abortError(): Error {
  const error = new Error("aborted");
  error.name = "AbortError";
  return error;
}
