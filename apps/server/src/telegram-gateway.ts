import type { ChatStreamEvent } from "@secho/contracts";
import { ChatServiceError } from "@secho/core";
import type {
  ChatService,
  ConversationRepository,
  IdGenerator,
  TelegramGatewayRepository,
  TelegramLinkService,
  TelegramOutboundMessage,
} from "@secho/core";
import { TelegramApiError } from "@secho/telegram";
import type { TelegramClient, TelegramMessage, TelegramUpdate } from "@secho/telegram";

const LONG_POLL_TIMEOUT_SECONDS = 25;
const TOKEN_WAIT_MS = 5000;
const NETWORK_RETRY_MS = 2000;
const TOKEN_INVALID_RETRY_MS = 60_000;
const RATE_LIMIT_RETRY_SECONDS = 5;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_RATE_LIMIT_MS = 2000;
const MAX_MESSAGE_CODE_UNITS = 4096;
const RATE_LIMIT_ENTRIES_LIMIT = 1024;
const OUTBOUND_BATCH_LIMIT = 20;
const OUTBOUND_MAX_RETRY_MS = 60_000;
const MAX_OUTBOUND_ERROR_LENGTH = 300;
const MAX_CHAT_QUEUE_PENDING = 5;
const DEFAULT_STOP_WAIT_MS = 5000;
const UNKNOWN_CHAT_ID = "0";
const DEFAULT_OUTBOUND_RETRY_DELAYS_MS = [4000, 8000, 16_000, 32_000, 60_000];

const BIND_GUIDE_TEXT = "请在 Web 设置页生成绑定码后发送 /start 绑定码。";
const BIND_SUCCESS_TEXT = "绑定成功，你们最近的对话已接上。直接发消息即可。";
const BIND_INVALID_TEXT = "绑定码无效或已过期，请在 Web 设置页重新生成。";
const HELP_TEXT = "发送文字即可和角色聊天；/unbind 解除绑定。";
const UNBIND_SUCCESS_TEXT = "已解除绑定。";
const NO_CONVERSATION_TEXT = "先在 Web 创建角色并开始对话。";
const BACKLOG_TEXT = "消息有点多，我慢慢来，你先等我一下";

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
  reliability: TelegramGatewayRepository;
  ids: IdGenerator;
  logger: TelegramGatewayLogger;
  clientFactory: (token: string) => TelegramClient;
  sleep?: TelegramGatewaySleep;
  now?: () => number;
  pollIntervalMs?: number;
  rateLimitMs?: number;
  outboundRetry?: number[];
  stopWaitMs?: number;
}

interface ChatQueueState {
  tail: Promise<void>;
  pending: number;
  backlogNotified: boolean;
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
  private readonly reliability: TelegramGatewayRepository;
  private readonly ids: IdGenerator;
  private readonly logger: TelegramGatewayLogger;
  private readonly clientFactory: (token: string) => TelegramClient;
  private readonly sleep: TelegramGatewaySleep;
  private readonly now: () => number;
  private readonly pollIntervalMs: number;
  private readonly rateLimitMs: number;
  private readonly outboundRetry: readonly number[];
  private readonly stopWaitMs: number;
  private readonly chatQueues = new Map<string, ChatQueueState>();
  private readonly lastHandledAt = new Map<string, number>();
  private drainTail: Promise<void> = Promise.resolve();
  private client: TelegramClient | null = null;
  private clientToken: string | null = null;
  private offset: number | null = null;
  private persistedOffset: number | null = null;
  private controller: AbortController | null = null;
  private processingController: AbortController | null = null;
  private pollSignal: AbortSignal | null = null;
  private loop: Promise<void> | null = null;
  private tokenMissing = false;

  constructor(options: TelegramGatewayOptions) {
    this.getToken = options.getToken;
    this.linkService = options.linkService;
    this.chat = options.chat;
    this.conversations = options.conversations;
    this.reliability = options.reliability;
    this.ids = options.ids;
    this.logger = options.logger;
    this.clientFactory = options.clientFactory;
    this.sleep = options.sleep ?? abortableSleep;
    this.now = options.now ?? Date.now;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.rateLimitMs = options.rateLimitMs ?? DEFAULT_RATE_LIMIT_MS;
    this.outboundRetry = options.outboundRetry ?? DEFAULT_OUTBOUND_RETRY_DELAYS_MS;
    this.stopWaitMs = options.stopWaitMs ?? DEFAULT_STOP_WAIT_MS;
  }

  start(): void {
    if (this.loop !== null) return;
    const controller = new AbortController();
    const processingController = new AbortController();
    this.controller = controller;
    this.processingController = processingController;
    this.pollSignal = controller.signal;
    this.logger.info({ pollIntervalMs: this.pollIntervalMs }, "Telegram long polling 网关已启动");
    this.loop = this.run(controller.signal, processingController.signal);
  }

  async stop(): Promise<void> {
    const loop = this.loop;
    if (loop === null) return;
    this.loop = null;
    const controller = this.controller;
    const processingController = this.processingController;
    this.controller = null;
    this.processingController = null;
    controller?.abort();
    await this.waitLimited(loop);
    processingController?.abort();
    await this.waitLimited(loop);
    this.pollSignal = null;
    await this.waitLimited(this.drainTail);
    this.logger.info({}, "Telegram long polling 网关已停止");
  }

  private async run(signal: AbortSignal, processingSignal: AbortSignal): Promise<void> {
    await this.loadOffset();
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
        await this.scheduleDrain(client);
        if (signal.aborted) break;
        const updates = await client.getUpdates({
          ...(this.offset === null ? {} : { offset: this.offset }),
          timeoutSeconds: LONG_POLL_TIMEOUT_SECONDS,
          signal,
        });
        if (signal.aborted) break;
        const lastUpdate = updates[updates.length - 1];
        if (lastUpdate !== undefined) {
          const nextOffset = lastUpdate.update_id + 1;
          this.offset = nextOffset;
          for (const update of updates) {
            if (signal.aborted) break;
            await this.processUpdate(client, update, processingSignal);
          }
          await Promise.all([...this.chatQueues.values()].map((queue) => queue.tail));
          if (signal.aborted) break;
          await this.reliability.saveOffset(nextOffset);
          this.persistedOffset = nextOffset;
        }
        await this.sleep(this.pollIntervalMs, signal);
      } catch (error) {
        this.offset = this.persistedOffset;
        if (signal.aborted) break;
        await this.handlePollingError(error, signal);
      }
    }
  }

  private async loadOffset(): Promise<void> {
    try {
      this.offset = await this.reliability.getOffset();
      this.persistedOffset = this.offset;
    } catch (error) {
      this.logger.warn({ err: error }, "读取 Telegram offset 失败，将依赖入站回执去重");
    }
  }

  private ensureClient(token: string): TelegramClient {
    if (this.client !== null && this.clientToken === token) return this.client;
    if (this.clientToken !== null) {
      this.offset = null;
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
    const chatId = message === undefined ? UNKNOWN_CHAT_ID : String(message.chat.id);
    const claimed = await this.reliability.claimUpdate(update.update_id, chatId);
    if (!claimed) {
      this.logger.debug(
        { updateId: update.update_id, chatId },
        "Telegram update 已处理过，跳过重复投递",
      );
      return;
    }
    if (message === undefined) return;
    if (message.chat.type !== "private") return;
    if (message.from?.is_bot === true) return;
    const text = message.text?.trim() ?? "";
    if (text.length === 0) return;
    this.scheduleMessage(client, message, text, signal);
  }

  private scheduleMessage(
    client: TelegramClient,
    message: TelegramMessage,
    text: string,
    signal: AbortSignal,
  ): void {
    const chatId = String(message.chat.id);
    const queue = this.ensureChatQueue(chatId);
    if (queue.pending >= MAX_CHAT_QUEUE_PENDING) {
      if (!queue.backlogNotified) {
        queue.backlogNotified = true;
        this.logger.debug({ chatId, pending: queue.pending }, "Telegram chat 积压，提示稍后发送");
        void this.appendChatTask(chatId, queue, signal, () =>
          this.sendText(client, chatId, BACKLOG_TEXT),
        );
      }
      return;
    }
    void this.appendChatTask(chatId, queue, signal, async () => {
      await this.throttleChat(chatId, signal);
      await this.dispatchMessage(client, message, text, signal);
    });
  }

  private ensureChatQueue(chatId: string): ChatQueueState {
    const existing = this.chatQueues.get(chatId);
    if (existing !== undefined) return existing;
    const queue: ChatQueueState = { tail: Promise.resolve(), pending: 0, backlogNotified: false };
    this.chatQueues.set(chatId, queue);
    return queue;
  }

  private appendChatTask(
    chatId: string,
    queue: ChatQueueState,
    signal: AbortSignal,
    task: () => Promise<void>,
  ): Promise<void> {
    queue.pending += 1;
    const run = queue.tail
      .then(() => {
        if (signal.aborted) return;
        return task();
      })
      .catch((error: unknown) => {
        this.logger.warn({ chatId, err: error }, "Telegram 消息处理失败");
      })
      .finally(() => {
        queue.pending -= 1;
        if (queue.pending === 0) {
          queue.backlogNotified = false;
          if (this.chatQueues.get(chatId) === queue) this.chatQueues.delete(chatId);
        }
      });
    queue.tail = run;
    return run;
  }

  private async throttleChat(chatId: string, signal: AbortSignal): Promise<void> {
    const previous = this.lastHandledAt.get(chatId);
    if (previous !== undefined) {
      const remaining = this.rateLimitMs - (this.now() - previous);
      if (remaining > 0) {
        this.logger.debug({ chatId, waitMs: remaining }, "Telegram chat 处理节流，等待后继续");
        await this.sleep(remaining, signal);
      }
    }
    this.lastHandledAt.set(chatId, this.now());
    if (this.lastHandledAt.size > RATE_LIMIT_ENTRIES_LIMIT) {
      const current = this.now();
      for (const [key, at] of this.lastHandledAt) {
        if (current - at >= this.rateLimitMs) this.lastHandledAt.delete(key);
      }
    }
  }

  private async dispatchMessage(
    client: TelegramClient,
    message: TelegramMessage,
    text: string,
    signal: AbortSignal,
  ): Promise<void> {
    const chatId = String(message.chat.id);
    const [head = "", ...args] = text.split(/\s+/);
    if (!head.startsWith("/")) {
      await this.handleChatMessage(client, message, text, signal);
      return;
    }
    const [command = ""] = head.slice(1).split("@");
    switch (command) {
      case "start":
        await this.handleStart(client, message, args);
        return;
      case "help":
        await this.sendText(client, chatId, HELP_TEXT);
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
    const chatId = String(message.chat.id);
    const code = args[0];
    if (code === undefined) {
      await this.sendText(client, chatId, BIND_GUIDE_TEXT);
      return;
    }
    try {
      await this.linkService.redeem(code, chatId, message.from?.username ?? null);
    } catch (error) {
      if (!(error instanceof ChatServiceError)) throw error;
      await this.sendText(client, chatId, BIND_INVALID_TEXT);
      return;
    }
    await this.sendText(client, chatId, BIND_SUCCESS_TEXT);
  }

  private async handleUnbind(client: TelegramClient, message: TelegramMessage): Promise<void> {
    const chatId = String(message.chat.id);
    const link = await this.linkService.findByChatId(chatId);
    if (link === null || link.status !== "active") {
      await this.sendText(client, chatId, BIND_GUIDE_TEXT);
      return;
    }
    await this.linkService.revoke(link.userId, link.id);
    await this.sendText(client, chatId, UNBIND_SUCCESS_TEXT);
  }

  private async handleChatMessage(
    client: TelegramClient,
    message: TelegramMessage,
    text: string,
    signal: AbortSignal,
  ): Promise<void> {
    const chatId = String(message.chat.id);
    const link = await this.linkService.findByChatId(chatId);
    if (link === null || link.status !== "active") {
      await this.sendText(client, chatId, BIND_GUIDE_TEXT);
      return;
    }
    const [conversation] = await this.conversations.listByOwnerWithPreview(link.userId);
    if (conversation === undefined) {
      await this.sendText(client, chatId, NO_CONVERSATION_TEXT);
      return;
    }
    const reply = await this.collectReply(link.userId, conversation.id, text, signal);
    if (signal.aborted || reply.trim().length === 0) return;
    await this.sendText(client, chatId, reply);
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

  private async sendText(client: TelegramClient, chatId: string, text: string): Promise<void> {
    const now = this.nowDate();
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + MAX_MESSAGE_CODE_UNITS, text.length);
      const boundary = text.charCodeAt(end - 1);
      if (end < text.length && boundary >= 0xd800 && boundary <= 0xdbff) end -= 1;
      await this.reliability.enqueueOutbound({
        id: this.ids.next(),
        chatId,
        text: text.slice(start, end),
        replyToMessageId: null,
        status: "pending",
        attempts: 0,
        nextAttemptAt: now,
        lastError: null,
        createdAt: now,
        sentAt: null,
      });
      start = end;
    }
    await this.scheduleDrain(client);
  }

  private scheduleDrain(client: TelegramClient): Promise<void> {
    const run = this.drainTail
      .then(() => {
        const signal = this.pollSignal;
        if (signal === null) return;
        return this.drainOutbound(client, signal);
      })
      .catch((error: unknown) => {
        this.logger.warn({ err: error }, "Telegram 外发队列处理失败");
      });
    this.drainTail = run;
    return run;
  }

  private async drainOutbound(client: TelegramClient, signal: AbortSignal): Promise<void> {
    let attempted = 0;
    while (attempted < OUTBOUND_BATCH_LIMIT && !signal.aborted) {
      const pending = await this.reliability.listPendingOutbound(
        OUTBOUND_BATCH_LIMIT,
        this.nowDate(),
      );
      if (pending.length === 0) return;
      for (const message of pending) {
        if (attempted >= OUTBOUND_BATCH_LIMIT || signal.aborted) return;
        attempted += 1;
        await this.sendOutbound(client, message);
      }
    }
  }

  private async sendOutbound(
    client: TelegramClient,
    message: TelegramOutboundMessage,
  ): Promise<void> {
    try {
      await client.sendMessage({
        chatId: message.chatId,
        text: message.text,
        ...(message.replyToMessageId === null
          ? {}
          : { replyToMessageId: Number(message.replyToMessageId) }),
      });
      await this.reliability.markOutboundSent(message.id, this.nowDate());
    } catch (error) {
      const attempts = message.attempts + 1;
      const lastError = this.outboundErrorText(error);
      const delay = this.outboundRetryDelay(error, attempts);
      this.logger.warn(
        { chatId: message.chatId, messageId: message.id, attempts, err: lastError },
        "Telegram 外发消息失败，稍后重试",
      );
      await this.reliability.markOutboundFailed(
        message.id,
        attempts,
        new Date(this.now() + delay),
        lastError,
      );
    }
  }

  private outboundRetryDelay(error: unknown, attempts: number): number {
    if (error instanceof TelegramApiError) {
      if (error.code === 429) {
        return (error.retryAfterSeconds ?? RATE_LIMIT_RETRY_SECONDS) * 1000;
      }
      if (error.code === 401 || error.code === 403) return OUTBOUND_MAX_RETRY_MS;
    }
    const index = Math.max(0, Math.min(attempts - 1, this.outboundRetry.length - 1));
    return this.outboundRetry[index] ?? OUTBOUND_MAX_RETRY_MS;
  }

  private outboundErrorText(error: unknown): string {
    const text = error instanceof Error ? error.message : String(error);
    const token = this.clientToken;
    const redacted = token === null ? text : text.split(token).join("[redacted]");
    return redacted.slice(0, MAX_OUTBOUND_ERROR_LENGTH);
  }

  private nowDate(): Date {
    return new Date(this.now());
  }

  private waitLimited(promise: Promise<void>): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.stopWaitMs);
      const finish = (): void => {
        clearTimeout(timer);
        resolve();
      };
      void promise.then(finish, finish);
    });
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
