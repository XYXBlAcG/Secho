import type { ReadableStream } from "node:stream/web";
import { ProxyAgent } from "undici";

const DEFAULT_BASE_URL = "https://api.telegram.org";
const DEFAULT_TIMEOUT_MS = 30_000;

export type TelegramChatId = number | string;
export type TelegramParseMode = "HTML" | "MarkdownV2" | "Markdown";
export type TelegramChatAction = "typing";

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: string;
  username?: string;
  title?: string;
  first_name?: string;
}

export interface TelegramMessage {
  message_id: number;
  date: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
  caption?: string;
  media_group_id?: string;
  photo?: Array<{
    file_id: string;
    file_unique_id: string;
    width: number;
    height: number;
    file_size?: number;
  }>;
  reply_to_message?: { message_id: number };
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

export interface GetUpdatesInput {
  offset?: number;
  timeoutSeconds?: number;
  signal?: AbortSignal;
}

export interface SendMessageInput {
  chatId: TelegramChatId;
  text: string;
  replyToMessageId?: number;
  parseMode?: TelegramParseMode;
}

export type TelegramStickerFormat = "static" | "animated" | "video";

export interface TelegramStickerThumbnail {
  file_id: string;
  width?: number;
  height?: number;
}

export interface TelegramSticker {
  file_id: string;
  emoji?: string;
  format: TelegramStickerFormat;
  thumbnail?: TelegramStickerThumbnail;
}

export interface TelegramStickerSet {
  name: string;
  stickers: TelegramSticker[];
}

export interface SendStickerInput {
  chatId: TelegramChatId;
  fileId: string;
}

export interface SendChatActionInput {
  chatId: TelegramChatId;
  action: TelegramChatAction;
}

export interface SetWebhookInput {
  url: string;
  secretToken?: string;
}

export interface TelegramClientOptions {
  token: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  proxyUrl?: string | null;
  proxyAgentFactory?: (proxyUrl: string) => unknown;
}

interface TelegramRequestOptions {
  method?: "GET" | "POST";
  query?: Record<string, string>;
  payload?: Record<string, unknown>;
  extraTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface TelegramClient {
  getMe(): Promise<TelegramUser>;
  downloadFile(fileId: string, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array>;
  getUpdates(input?: GetUpdatesInput): Promise<TelegramUpdate[]>;
  sendMessage(input: SendMessageInput): Promise<TelegramMessage>;
  getStickerSet(name: string): Promise<TelegramStickerSet>;
  sendSticker(input: SendStickerInput): Promise<TelegramMessage>;
  sendChatAction(input: SendChatActionInput): Promise<void>;
  setWebhook(input: SetWebhookInput): Promise<void>;
  deleteWebhook(): Promise<void>;
}

export class TelegramApiError extends Error {
  readonly code: number;
  readonly description: string;
  readonly retryAfterSeconds: number | null;

  constructor(code: number, description: string, retryAfterSeconds: number | null = null) {
    super(description);
    this.name = "TelegramApiError";
    this.code = code;
    this.description = description;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

interface TelegramEnvelope<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export function createTelegramClient(options: TelegramClientOptions): TelegramClient {
  const token = options.token.trim();
  if (token.length === 0) throw new Error("Telegram Bot Token 不能为空");
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const transportFetch = options.fetch ?? globalThis.fetch;
  const proxyUrl = options.proxyUrl?.trim() ?? "";
  const proxyAgentFactory = options.proxyAgentFactory ?? ((url: string) => new ProxyAgent(url));
  let fetchImpl: typeof fetch = transportFetch;
  if (proxyUrl.length > 0) {
    let parsedProxy: URL;
    try {
      parsedProxy = new URL(proxyUrl);
    } catch {
      throw new Error("Telegram 代理地址不是合法 URL");
    }
    if (parsedProxy.protocol !== "http:" && parsedProxy.protocol !== "https:")
      throw new Error("Telegram 代理仅支持 http/https 代理地址");
    const dispatcher = proxyAgentFactory(proxyUrl) as NonNullable<RequestInit["dispatcher"]>;
    fetchImpl = (input, init) => transportFetch(input, { ...init, dispatcher });
  }
  const botUrl = `${baseUrl}/bot${token}`;

  async function request<T>(method: string, options: TelegramRequestOptions = {}): Promise<T> {
    const url = new URL(`${botUrl}/${method}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(key, value);
    }
    const httpMethod = options.method ?? "POST";
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(
      () => {
        timedOut = true;
        controller.abort();
      },
      timeoutMs + (options.extraTimeoutMs ?? 0),
    );
    const onAbort = () => controller.abort();
    const signal = options.signal;
    if (signal !== undefined) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    const transportError = (): TelegramApiError => {
      if (timedOut) return new TelegramApiError(0, "请求超时");
      if (signal?.aborted === true) return new TelegramApiError(0, "请求已取消");
      return new TelegramApiError(0, "网络请求失败");
    };
    try {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: httpMethod,
          ...(httpMethod === "GET"
            ? {}
            : {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(options.payload ?? {}),
              }),
          signal: controller.signal,
        });
      } catch {
        throw transportError();
      }
      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch {
        if (timedOut || signal?.aborted === true) throw transportError();
        throw new TelegramApiError(response.status, "Telegram 响应不是合法 JSON");
      }
      if (typeof parsed !== "object" || parsed === null)
        throw new TelegramApiError(response.status, "Telegram 响应格式无效");
      const data = parsed as TelegramEnvelope<T>;
      if (typeof data.ok !== "boolean")
        throw new TelegramApiError(response.status, "Telegram 响应格式无效");
      if (!data.ok || !response.ok) {
        const description =
          typeof data.description === "string" && data.description.length > 0
            ? data.description
            : `Telegram 请求失败：HTTP ${response.status}`;
        throw new TelegramApiError(
          data.error_code ?? response.status,
          description,
          data.parameters?.retry_after ?? null,
        );
      }
      return data.result as T;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  return {
    getMe: () => request<TelegramUser>("getMe"),
    async downloadFile(fileId, maxBytes, signal) {
      const file = await request<{ file_path?: string; file_size?: number }>("getFile", {
        payload: { file_id: fileId },
        ...(signal ? { signal } : {}),
      });
      if (
        !file.file_path ||
        !/^[a-zA-Z0-9_./-]+$/.test(file.file_path) ||
        file.file_path.split("/").includes("..")
      )
        throw new TelegramApiError(0, "文件路径无效");
      if ((file.file_size ?? 0) > maxBytes) throw new TelegramApiError(0, "文件超过大小限制");
      const combined = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      try {
        const response = await fetchImpl(`${baseUrl}/file/bot${token}/${file.file_path}`, {
          signal: combined,
          redirect: "error",
        });
        if (!response.ok || !response.body)
          throw new TelegramApiError(response.status, "文件下载失败");
        const chunks: Uint8Array[] = [];
        let length = 0;
        const reader = (response.body as ReadableStream<Uint8Array>).getReader();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > maxBytes) throw new TelegramApiError(0, "文件超过大小限制");
            chunks.push(value);
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        return new Uint8Array(Buffer.concat(chunks));
      } catch (error) {
        if (error instanceof TelegramApiError) throw error;
        throw new TelegramApiError(0, combined.aborted ? "文件下载已取消或超时" : "文件下载失败");
      }
    },
    async getUpdates(input = {}) {
      return request<TelegramUpdate[]>("getUpdates", {
        payload: {
          ...(input.offset === undefined ? {} : { offset: input.offset }),
          ...(input.timeoutSeconds === undefined ? {} : { timeout: input.timeoutSeconds }),
        },
        extraTimeoutMs: (input.timeoutSeconds ?? 0) * 1000,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
    },
    sendMessage(input) {
      return request<TelegramMessage>("sendMessage", {
        payload: {
          chat_id: input.chatId,
          text: input.text,
          ...(input.replyToMessageId === undefined
            ? {}
            : { reply_to_message_id: input.replyToMessageId }),
          ...(input.parseMode === undefined ? {} : { parse_mode: input.parseMode }),
        },
      });
    },
    async getStickerSet(name) {
      const result = await request<unknown>("getStickerSet", {
        method: "GET",
        query: { name },
      });
      const record =
        typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
      const stickers: TelegramSticker[] = [];
      if (Array.isArray(record.stickers)) {
        for (const entry of record.stickers as readonly unknown[]) {
          if (typeof entry !== "object" || entry === null) continue;
          const sticker = entry as Record<string, unknown>;
          const fileId = sticker.file_id;
          if (typeof fileId !== "string" || fileId.length === 0) continue;
          const format: TelegramStickerFormat =
            sticker.is_video === true
              ? "video"
              : sticker.is_animated === true
                ? "animated"
                : "static";
          const thumbnail = sticker.thumbnail;
          const thumbnailFileId =
            typeof thumbnail === "object" && thumbnail !== null
              ? (thumbnail as Record<string, unknown>).file_id
              : undefined;
          stickers.push({
            file_id: fileId,
            format,
            ...(typeof sticker.emoji === "string" ? { emoji: sticker.emoji } : {}),
            ...(typeof thumbnailFileId === "string"
              ? {
                  thumbnail: {
                    file_id: thumbnailFileId,
                    ...(typeof (thumbnail as Record<string, unknown>).width === "number"
                      ? { width: (thumbnail as Record<string, unknown>).width as number }
                      : {}),
                    ...(typeof (thumbnail as Record<string, unknown>).height === "number"
                      ? { height: (thumbnail as Record<string, unknown>).height as number }
                      : {}),
                  },
                }
              : {}),
          });
        }
      }
      return {
        name: typeof record.name === "string" ? record.name : name,
        stickers,
      };
    },
    sendSticker(input) {
      return request<TelegramMessage>("sendSticker", {
        payload: { chat_id: input.chatId, sticker: input.fileId },
      });
    },
    async sendChatAction(input) {
      await request<boolean>("sendChatAction", {
        payload: { chat_id: input.chatId, action: input.action },
      });
    },
    async setWebhook(input) {
      await request<boolean>("setWebhook", {
        payload: {
          url: input.url,
          ...(input.secretToken === undefined ? {} : { secret_token: input.secretToken }),
        },
      });
    },
    async deleteWebhook() {
      await request<boolean>("deleteWebhook");
    },
  };
}
