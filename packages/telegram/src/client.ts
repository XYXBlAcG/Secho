const DEFAULT_BASE_URL = "https://api.telegram.org";
const DEFAULT_TIMEOUT_MS = 30_000;

export type TelegramChatId = number | string;
export type TelegramParseMode = "HTML" | "MarkdownV2" | "Markdown";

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

export interface SetWebhookInput {
  url: string;
  secretToken?: string;
}

export interface TelegramClientOptions {
  token: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface TelegramClient {
  getMe(): Promise<TelegramUser>;
  getUpdates(input?: GetUpdatesInput): Promise<TelegramUpdate[]>;
  sendMessage(input: SendMessageInput): Promise<TelegramMessage>;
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
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const botUrl = `${baseUrl}/bot${token}`;

  async function call<T>(
    method: string,
    payload: Record<string, unknown>,
    extraTimeoutMs = 0,
    signal?: AbortSignal,
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs + extraTimeoutMs);
    const onAbort = () => controller.abort();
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
        response = await fetchImpl(`${botUrl}/${method}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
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
    getMe: () => call<TelegramUser>("getMe", {}),
    async getUpdates(input = {}) {
      const payload = {
        ...(input.offset === undefined ? {} : { offset: input.offset }),
        ...(input.timeoutSeconds === undefined ? {} : { timeout: input.timeoutSeconds }),
      };
      return call<TelegramUpdate[]>(
        "getUpdates",
        payload,
        (input.timeoutSeconds ?? 0) * 1000,
        input.signal,
      );
    },
    sendMessage(input) {
      return call<TelegramMessage>("sendMessage", {
        chat_id: input.chatId,
        text: input.text,
        ...(input.replyToMessageId === undefined
          ? {}
          : { reply_to_message_id: input.replyToMessageId }),
        ...(input.parseMode === undefined ? {} : { parse_mode: input.parseMode }),
      });
    },
    async setWebhook(input) {
      await call<boolean>("setWebhook", {
        url: input.url,
        ...(input.secretToken === undefined ? {} : { secret_token: input.secretToken }),
      });
    },
    async deleteWebhook() {
      await call<boolean>("deleteWebhook", {});
    },
  };
}
