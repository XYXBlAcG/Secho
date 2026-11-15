import type { ChatStreamEvent } from "@secho/contracts";
import { ChatServiceError } from "@secho/core";
import type { ChatService, ConversationRepository, TelegramLinkService } from "@secho/core";
import { TelegramApiError } from "@secho/telegram";
import type {
  TelegramChatId,
  TelegramClient,
  TelegramMessage,
  TelegramUpdate,
} from "@secho/telegram";

const LONG_POLL_TIMEOUT_SECONDS = 25;
const TOKEN_WAIT_MS = 5000;
const NETWORK_RETRY_MS = 2000;
const TOKEN_INVALID_RETRY_MS = 60_000;
const RATE_LIMIT_RETRY_SECONDS = 5;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_RATE_LIMIT_MS = 2000;
const MAX_MESSAGE_CODE_UNITS = 4096;
const RATE_LIMIT_ENTRIES_LIMIT = 1024;

const BIND_GUIDE_TEXT = "请在 Web 设置页生成绑定码后发送 /start 绑定码。";
const BIND_SUCCESS_TEXT = "绑定成功，你们最近的对话已接上。直接发消息即可。";
const BIND_INVALID_TEXT = "绑定码无效或已过期，请在 Web 设置页重新生成。";
const HELP_TEXT = "发送文字即可和角色聊天；/unbind 解除绑定。";
const UNBIND_SUCCESS_TEXT = "已解除绑定。";
const NO_CONVERSATION_TEXT = "先在 Web 创建角色并开始对话。";

export interface TelegramGatewayLogger {
  debug(context: Record<string, unknown>, message: string): void;
  info(context: Record<string, unknown>, message: string): void;
  warn(context: Record<string, unknown>, message: string): void;
}

export type TelegramGatewaySleep = (milliseconds: number, signal: AbortSignal) => Promise<void>;

export interface TelegramGatewayOptions {
  getToken: () => Promise<string | null>;
  linkService: Pick<TelegramLinkService, "redeem" | "findByChatId" | "revoke">;
  chat: Pick<ChatService, "send">;
  conversations: Pick<ConversationRepository, "listByOwnerWithPreview">;
  logger: TelegramGatewayLogger;
  clientFactory: (token: string) => TelegramClient;
  sleep?: TelegramGatewaySleep;
  now?: () => number;
  pollIntervalMs?: number;
  rateLimitMs?: number;
}

function abortableSleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export class TelegramGateway {
  private readonly getToken: () => Promise<string | null>;
  private readonly linkService: Pick<TelegramLinkService, "redeem" | "findByChatId" | "revoke">;
  private readonly chat: Pick<ChatService, "send">;
  private readonly conversations: Pick<ConversationRepository, "listByOwnerWithPreview">;
  private readonly logger: TelegramGatewayLogger;
  private readonly clientFactory: (token: string) => TelegramClient;
  private readonly sleep: TelegramGatewaySleep;
  private readonly now: () => number;
  private readonly pollIntervalMs: number;
  private readonly rateLimitMs: number;
  private readonly lastHandledAt = new Map<string, number>();
  private client: TelegramClient | null = null;
  private clientToken: string | null = null;
  private offset: number | undefined;
  private controller: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private tokenMissing = false;

  constructor(options: TelegramGatewayOptions) {
    this.getToken = options.getToken;
    this.linkService = options.linkService;
    this.chat = options.chat;
    this.conversations = options.conversations;
    this.logger = options.logger;
    this.clientFactory = options.clientFactory;
    this.sleep = options.sleep ?? abortableSleep;
    this.now = options.now ?? Date.now;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.rateLimitMs = options.rateLimitMs ?? DEFAULT_RATE_LIMIT_MS;
  }

  start(): void {
    if (this.loop !== null) return;
    const controller = new AbortController();
    this.controller = controller;
    this.logger.info({ pollIntervalMs: this.pollIntervalMs }, "Telegram long polling 网关已启动");
    this.loop = this.run(controller.signal);
  }

  async stop(): Promise<void> {
    const loop = this.loop;
    if (loop === null) return;
    this.controller?.abort();
    await loop;
    this.loop = null;
    this.controller = null;
    this.logger.info({}, "Telegram long polling 网关已停止");
  }

  private async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        const token = await this.getToken();
        if (token === null) {
          if (!this.tokenMissing) {
            this.tokenMissing = true;
            this.logger.info({}, "未配置 Telegram Bot Token，等待 Web 设置页保存");
          }
          await this.sleep(TOKEN_WAIT_MS, signal);
          continue;
        }
        if (this.tokenMissing) {
          this.tokenMissing = false;
          this.logger.info({}, "已检测到 Telegram Bot Token，开始 long polling");
        }
        const client = this.ensureClient(token);
        const updates = await client.getUpdates({
          ...(this.offset === undefined ? {} : { offset: this.offset }),
          timeoutSeconds: LONG_POLL_TIMEOUT_SECONDS,
          signal,
        });
        if (signal.aborted) break;
        const lastUpdate = updates[updates.length - 1];
        if (lastUpdate !== undefined) this.offset = lastUpdate.update_id + 1;
        for (const update of updates) {
          if (signal.aborted) break;
          await this.processUpdate(client, update, signal);
        }
        await this.sleep(this.pollIntervalMs, signal);
      } catch (error) {
        if (signal.aborted) break;
        await this.handlePollingError(error, signal);
      }
    }
  }

  private ensureClient(token: string): TelegramClient {
    if (this.client !== null && this.clientToken === token) return this.client;
    if (this.clientToken !== null) {
      this.offset = undefined;
      this.logger.info({}, "Telegram Bot Token 已变更，重建 Bot 客户端");
    }
    this.client = this.clientFactory(token);
    this.clientToken = token;
    return this.client;
  }

  private async processUpdate(
    client: TelegramClient,
    update: TelegramUpdate,
    signal: AbortSignal,
  ): Promise<void> {
    const message = update.message;
    if (message === undefined) return;
    if (message.chat.type !== "private") return;
    if (message.from?.is_bot === true) return;
    const text = message.text?.trim() ?? "";
    if (text.length === 0) return;
    try {
      await this.dispatchMessage(client, message, text, signal);
    } catch (error) {
      if (signal.aborted) return;
      this.logger.warn({ chatId: String(message.chat.id), err: error }, "Telegram 消息处理失败");
    }
  }

  private async dispatchMessage(
    client: TelegramClient,
    message: TelegramMessage,
    text: string,
    signal: AbortSignal,
  ): Promise<void> {
    const [head = "", ...args] = text.split(/\s+/);
    if (!head.startsWith("/")) {
      await this.handleText(client, message, text, signal);
      return;
    }
    const [command = ""] = head.slice(1).split("@");
    switch (command) {
      case "start":
        await this.handleStart(client, message, args);
        return;
      case "help":
        await this.sendText(client, message.chat.id, HELP_TEXT);
        return;
      case "unbind":
        await this.handleUnbind(client, message);
        return;
      default:
        return;
    }
  }

  private async handleStart(
    client: TelegramClient,
    message: TelegramMessage,
    args: string[],
  ): Promise<void> {
    const code = args[0];
    if (code === undefined) {
      await this.sendText(client, message.chat.id, BIND_GUIDE_TEXT);
      return;
    }
    try {
      await this.linkService.redeem(code, String(message.chat.id), message.from?.username ?? null);
    } catch (error) {
      if (!(error instanceof ChatServiceError)) throw error;
      await this.sendText(client, message.chat.id, BIND_INVALID_TEXT);
      return;
    }
    await this.sendText(client, message.chat.id, BIND_SUCCESS_TEXT);
  }

  private async handleUnbind(client: TelegramClient, message: TelegramMessage): Promise<void> {
    const link = await this.linkService.findByChatId(String(message.chat.id));
    if (link === null || link.status !== "active") {
      await this.sendText(client, message.chat.id, BIND_GUIDE_TEXT);
      return;
    }
    await this.linkService.revoke(link.userId, link.id);
    await this.sendText(client, message.chat.id, UNBIND_SUCCESS_TEXT);
  }

  private async handleText(
    client: TelegramClient,
    message: TelegramMessage,
    text: string,
    signal: AbortSignal,
  ): Promise<void> {
    const chatId = String(message.chat.id);
    const handledAt = this.now();
    const previous = this.lastHandledAt.get(chatId);
    if (previous !== undefined && handledAt - previous < this.rateLimitMs) {
      this.logger.debug({ chatId }, "Telegram 消息触发限流，已忽略");
      return;
    }
    this.lastHandledAt.set(chatId, handledAt);
    if (this.lastHandledAt.size > RATE_LIMIT_ENTRIES_LIMIT) {
      for (const [key, at] of this.lastHandledAt)
        if (handledAt - at >= this.rateLimitMs) this.lastHandledAt.delete(key);
    }
    const link = await this.linkService.findByChatId(chatId);
    if (link === null || link.status !== "active") {
      await this.sendText(client, message.chat.id, BIND_GUIDE_TEXT);
      return;
    }
    const [conversation] = await this.conversations.listByOwnerWithPreview(link.userId);
    if (conversation === undefined) {
      await this.sendText(client, message.chat.id, NO_CONVERSATION_TEXT);
      return;
    }
    const reply = await this.collectReply(link.userId, conversation.id, text, signal);
    if (signal.aborted || reply.trim().length === 0) return;
    await this.sendText(client, message.chat.id, reply);
  }

  private async collectReply(
    ownerId: string,
    conversationId: string,
    content: string,
    signal: AbortSignal,
  ): Promise<string> {
    let reply = "";
    const events: AsyncIterable<ChatStreamEvent> = this.chat.send({
      ownerId,
      conversationId,
      content,
      signal,
    });
    for await (const event of events) {
      if (event.type === "message.delta") reply += event.text;
      else if (event.type === "error") return event.message;
      else if (event.type === "message.done") break;
    }
    return reply;
  }

  private async sendText(
    client: TelegramClient,
    chatId: TelegramChatId,
    text: string,
  ): Promise<void> {
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + MAX_MESSAGE_CODE_UNITS, text.length);
      const boundary = text.charCodeAt(end - 1);
      if (end < text.length && boundary >= 0xd800 && boundary <= 0xdbff) end -= 1;
      await client.sendMessage({ chatId, text: text.slice(start, end) });
      start = end;
    }
  }

  private async handlePollingError(error: unknown, signal: AbortSignal): Promise<void> {
    if (error instanceof TelegramApiError) {
      if (error.code === 401 || error.code === 403) {
        this.logger.warn(
          { code: error.code, description: error.description },
          "Telegram Bot Token 无效或已失效，稍后重试",
        );
        await this.sleep(TOKEN_INVALID_RETRY_MS, signal);
        return;
      }
      if (error.code === 429) {
        const retryAfterSeconds = error.retryAfterSeconds ?? RATE_LIMIT_RETRY_SECONDS;
        this.logger.warn(
          { code: error.code, retryAfterSeconds },
          "Telegram 请求被限流，退避后重试",
        );
        await this.sleep(retryAfterSeconds * 1000, signal);
        return;
      }
      this.logger.warn(
        { code: error.code, description: error.description },
        "Telegram long polling 失败，退避后重试",
      );
      await this.sleep(NETWORK_RETRY_MS, signal);
      return;
    }
    this.logger.warn({ err: error }, "Telegram long polling 异常，退避后重试");
    await this.sleep(NETWORK_RETRY_MS, signal);
  }
}
