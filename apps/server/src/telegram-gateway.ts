import { extractStickerIntents, splitChatReply } from "@secho/contracts";
import type { CharacterDto, ChatStreamEvent } from "@secho/contracts";
import { ChatServiceError } from "@secho/core";
import type {
  CharacterService,
  ChatService,
  ConversationRepository,
  ConversationService,
  ConversationWithLastMessage,
  IdGenerator,
  TelegramGatewayRepository,
  TelegramLink,
  TelegramLinkService,
  TelegramOutboundMessage,
} from "@secho/core";
import { TelegramApiError } from "@secho/telegram";
import type { TelegramClient, TelegramMessage, TelegramUpdate } from "@secho/telegram";
import { TelegramStickerCatalog } from "./telegram-sticker-catalog.ts";
import type { StickerCatalog } from "./telegram-sticker-catalog.ts";

const LONG_POLL_TIMEOUT_SECONDS = 25;
const TOKEN_WAIT_MS = 5000;
const NETWORK_RETRY_MS = 2000;
const TOKEN_INVALID_RETRY_MS = 60_000;
const RATE_LIMIT_RETRY_SECONDS = 5;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_RATE_LIMIT_MS = 2000;
const MAX_MESSAGE_CODE_UNITS = 4096;
const MAX_CHAT_SEGMENTS = 8;
const MAX_STICKERS_PER_REPLY = 2;
const DEFAULT_SEGMENT_DELAY_MS = 400;
const RATE_LIMIT_ENTRIES_LIMIT = 1024;
const OUTBOUND_BATCH_LIMIT = 20;
const OUTBOUND_MAX_RETRY_MS = 60_000;
const MAX_OUTBOUND_ERROR_LENGTH = 300;
const MAX_CHAT_QUEUE_PENDING = 5;
const DEFAULT_STOP_WAIT_MS = 5000;
const UNKNOWN_CHAT_ID = "0";
const DEFAULT_OUTBOUND_RETRY_DELAYS_MS = [4000, 8000, 16_000, 32_000, 60_000];
const PREVIEW_CODE_UNITS = 20;

const BIND_GUIDE_TEXT = "请在 Web 设置页生成绑定码后发送 /start 绑定码。";
const BIND_SUCCESS_TEXT = "绑定成功，你们最近的对话已接上。直接发消息即可。";
const BIND_INVALID_TEXT = "绑定码无效或已过期，请在 Web 设置页重新生成。";
const HELP_TEXT = [
  "发送文字即可和当前角色聊天。",
  "/characters 查看角色列表",
  "/chat 查看最近会话，/chat <序号> 切换会话",
  "/new <序号> 和指定角色开始新对话",
  "/who 查看当前聊天的角色",
  "/unbind 解除绑定",
].join("\n");
const UNBIND_SUCCESS_TEXT = "已解除绑定。";
const NO_CHARACTERS_TEXT = "还没有角色，先到 Web 角色页创建角色。";
const NO_CONVERSATION_TEXT = "还没有会话，先用 /new <角色序号> 开始新对话。";
const NO_ACTIVE_CONVERSATION_TEXT = "当前没有选中的会话，发送 /chat 查看最近会话。";
const UNKNOWN_COMMAND_TEXT = "未知命令，发送 /help 查看可用命令。";
const CHAT_USAGE_TEXT = "用法：/chat 查看最近会话，/chat <序号> 切换会话。";
const CHAT_RANGE_TEXT = "会话序号超出范围，发送 /chat 查看最近会话。";
const NEW_USAGE_TEXT = "用法：/new <角色序号>，发送 /characters 查看角色列表。";
const NEW_RANGE_TEXT = "角色序号超出范围，发送 /characters 查看角色列表。";
const CHARACTERS_TITLE = "角色列表：";
const CHAT_TITLE = "最近会话：";
const ACTIVE_CONVERSATION_MARKER = " ← 当前会话";
const EMPTY_PREVIEW_TEXT = "还没有消息";
const UNKNOWN_CHARACTER_NAME = "未知角色";
const BACKLOG_TEXT = "消息有点多，我慢慢来，你先等我一下";
const BUSY_TEXT = "对方正在回复，请稍候";

function parseSequence(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const sequence = Number(value);
  return sequence > 0 ? sequence : null;
}

function conversationPreview(conversation: ConversationWithLastMessage): string {
  const preview = conversation.lastMessage?.preview.trim() ?? "";
  if (preview.length === 0) return EMPTY_PREVIEW_TEXT;
  const truncated = preview.slice(0, PREVIEW_CODE_UNITS);
  return preview.length > PREVIEW_CODE_UNITS ? `${truncated}…` : truncated;
}

function characterName(
  characters: readonly CharacterDto[],
  characterId: string,
  fallback: string | null,
): string {
  const character = characters.find((entry) => entry.id === characterId);
  return character?.name ?? fallback ?? UNKNOWN_CHARACTER_NAME;
}

function splitMessageText(text: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + MAX_MESSAGE_CODE_UNITS, text.length);
    const boundary = text.charCodeAt(end - 1);
    if (end < text.length && boundary >= 0xd800 && boundary <= 0xdbff) end -= 1;
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

export interface TelegramGatewayLogger {
  debug(context: Record<string, unknown>, message: string): void;
  info(context: Record<string, unknown>, message: string): void;
  warn(context: Record<string, unknown>, message: string): void;
}

export type TelegramGatewaySleep = (milliseconds: number, signal: AbortSignal) => Promise<void>;

export interface TelegramGatewayOptions {
  getToken: () => Promise<string | null>;
  linkService: Pick<
    TelegramLinkService,
    "redeem" | "findByChatId" | "revoke" | "setActiveConversation"
  >;
  characterService: Pick<CharacterService, "list" | "get">;
  conversationService: Pick<ConversationService, "create">;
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
  segmentDelayMs?: number;
  stickerPack: string | null;
  stickerCatalog?: StickerCatalog;
}

interface ChatQueueState {
  tail: Promise<void>;
  pending: number;
  backlogNotified: boolean;
}

type OutboundContent = { kind: "text"; text: string } | { kind: "sticker"; stickerFileId: string };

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
  private readonly linkService: Pick<
    TelegramLinkService,
    "redeem" | "findByChatId" | "revoke" | "setActiveConversation"
  >;
  private readonly characterService: Pick<CharacterService, "list" | "get">;
  private readonly conversationService: Pick<ConversationService, "create">;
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
  private readonly segmentDelayMs: number;
  private readonly stickerPack: string | null;
  private readonly injectedStickerCatalog: StickerCatalog | null;
  private stickerCatalog: StickerCatalog | null = null;
  private readonly chatQueues = new Map<string, ChatQueueState>();
  private readonly lastHandledAt = new Map<string, number>();
  private readonly drainTimers = new Set<ReturnType<typeof setTimeout>>();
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
    this.characterService = options.characterService;
    this.conversationService = options.conversationService;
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
    this.segmentDelayMs = options.segmentDelayMs ?? DEFAULT_SEGMENT_DELAY_MS;
    this.stickerPack = options.stickerPack;
    this.injectedStickerCatalog = options.stickerCatalog ?? null;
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
    for (const timer of this.drainTimers) clearTimeout(timer);
    this.drainTimers.clear();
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
    const client = this.clientFactory(token);
    this.client = client;
    this.clientToken = token;
    this.stickerCatalog =
      this.injectedStickerCatalog ?? new TelegramStickerCatalog({ client, logger: this.logger });
    return client;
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
      case "characters":
        await this.handleCharacters(client, message);
        return;
      case "chat":
        await this.handleChatCommand(client, message, args);
        return;
      case "new":
        await this.handleNewConversation(client, message, args);
        return;
      case "who":
        await this.handleWho(client, message);
        return;
      default:
        await this.sendText(client, chatId, UNKNOWN_COMMAND_TEXT);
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
    const link = await this.requireLink(client, chatId);
    if (link === null) return;
    await this.linkService.revoke(link.userId, link.id);
    await this.sendText(client, chatId, UNBIND_SUCCESS_TEXT);
  }

  private async requireLink(client: TelegramClient, chatId: string): Promise<TelegramLink | null> {
    const link = await this.linkService.findByChatId(chatId);
    if (link === null || link.status !== "active") {
      await this.sendText(client, chatId, BIND_GUIDE_TEXT);
      return null;
    }
    return link;
  }

  private async handleCharacters(client: TelegramClient, message: TelegramMessage): Promise<void> {
    const chatId = String(message.chat.id);
    const link = await this.requireLink(client, chatId);
    if (link === null) return;
    const characters = await this.characterService.list(link.userId);
    if (characters.length === 0) {
      await this.sendText(client, chatId, NO_CHARACTERS_TEXT);
      return;
    }
    const active = await this.findActiveConversation(link);
    const lines = characters.map((character, index) => {
      const marker = character.id === active?.characterId ? ACTIVE_CONVERSATION_MARKER : "";
      return `${index + 1}. ${character.name}${marker}`;
    });
    await this.sendText(client, chatId, `${CHARACTERS_TITLE}\n${lines.join("\n")}`);
  }

  private async handleChatCommand(
    client: TelegramClient,
    message: TelegramMessage,
    args: string[],
  ): Promise<void> {
    const chatId = String(message.chat.id);
    const link = await this.requireLink(client, chatId);
    if (link === null) return;
    const raw = args[0];
    if (raw !== undefined) {
      const sequence = parseSequence(raw);
      if (sequence === null) {
        await this.sendText(client, chatId, CHAT_USAGE_TEXT);
        return;
      }
      const conversations = await this.conversations.listByOwnerWithPreview(link.userId);
      if (conversations.length === 0) {
        await this.sendText(client, chatId, NO_CONVERSATION_TEXT);
        return;
      }
      const target = conversations[sequence - 1];
      if (target === undefined) {
        await this.sendText(client, chatId, CHAT_RANGE_TEXT);
        return;
      }
      const characters = await this.characterService.list(link.userId);
      await this.linkService.setActiveConversation(link.userId, link.id, target.id);
      await this.sendText(
        client,
        chatId,
        `现在和「${characterName(characters, target.characterId, target.title)}」聊天`,
      );
      return;
    }
    const conversations = await this.conversations.listByOwnerWithPreview(link.userId);
    if (conversations.length === 0) {
      await this.sendText(client, chatId, NO_CONVERSATION_TEXT);
      return;
    }
    const characters = await this.characterService.list(link.userId);
    const lines = conversations.map(
      (conversation, index) =>
        `${index + 1}. ${characterName(characters, conversation.characterId, conversation.title)} — ${conversationPreview(conversation)}`,
    );
    await this.sendText(client, chatId, `${CHAT_TITLE}\n${lines.join("\n")}`);
  }

  private async handleNewConversation(
    client: TelegramClient,
    message: TelegramMessage,
    args: string[],
  ): Promise<void> {
    const chatId = String(message.chat.id);
    const link = await this.requireLink(client, chatId);
    if (link === null) return;
    const sequence = parseSequence(args[0]);
    if (sequence === null) {
      await this.sendText(client, chatId, NEW_USAGE_TEXT);
      return;
    }
    const characters = await this.characterService.list(link.userId);
    if (characters.length === 0) {
      await this.sendText(client, chatId, NO_CHARACTERS_TEXT);
      return;
    }
    const target = characters[sequence - 1];
    if (target === undefined) {
      await this.sendText(client, chatId, NEW_RANGE_TEXT);
      return;
    }
    const conversation = await this.conversationService.create(link.userId, {
      characterId: target.id,
    });
    await this.linkService.setActiveConversation(link.userId, link.id, conversation.id);
    await this.sendText(client, chatId, `已开始和「${target.name}」的新对话`);
  }

  private async handleWho(client: TelegramClient, message: TelegramMessage): Promise<void> {
    const chatId = String(message.chat.id);
    const link = await this.requireLink(client, chatId);
    if (link === null) return;
    const active = await this.findActiveConversation(link);
    if (active === null) {
      if (link.activeConversationId !== null) {
        await this.linkService.setActiveConversation(link.userId, link.id, null);
      }
      await this.sendText(client, chatId, NO_ACTIVE_CONVERSATION_TEXT);
      return;
    }
    const characters = await this.characterService.list(link.userId);
    await this.sendText(
      client,
      chatId,
      `当前和「${characterName(characters, active.characterId, active.title)}」聊天`,
    );
  }

  private async findActiveConversation(
    link: TelegramLink,
  ): Promise<ConversationWithLastMessage | null> {
    const activeId = link.activeConversationId;
    if (activeId === null) return null;
    const conversations = await this.conversations.listByOwnerWithPreview(link.userId);
    return conversations.find((conversation) => conversation.id === activeId) ?? null;
  }

  private async resolveActiveConversation(
    link: TelegramLink,
  ): Promise<ConversationWithLastMessage | null> {
    const conversations = await this.conversations.listByOwnerWithPreview(link.userId);
    const activeId = link.activeConversationId;
    if (activeId !== null) {
      const active = conversations.find((conversation) => conversation.id === activeId);
      if (active !== undefined) return active;
      await this.linkService.setActiveConversation(link.userId, link.id, null);
      this.logger.info(
        { chatId: link.chatId, conversationId: activeId },
        "Telegram 活跃会话已失效，清空后回退最近会话",
      );
    }
    return conversations[0] ?? null;
  }

  private async handleChatMessage(
    client: TelegramClient,
    message: TelegramMessage,
    text: string,
    signal: AbortSignal,
  ): Promise<void> {
    const chatId = String(message.chat.id);
    const link = await this.requireLink(client, chatId);
    if (link === null) return;
    const conversation = await this.resolveActiveConversation(link);
    if (conversation === null) {
      await this.sendText(client, chatId, NO_CONVERSATION_TEXT);
      return;
    }
    let reply: string;
    try {
      reply = await this.collectReply(link.userId, conversation.id, text, signal);
    } catch (error) {
      if (error instanceof ChatServiceError && error.code === "conversation_busy") {
        await this.sendText(client, chatId, BUSY_TEXT);
        return;
      }
      throw error;
    }
    if (signal.aborted) return;
    const segments = splitChatReply(reply, { allowMultiple: true });
    const stickerIntents = extractStickerIntents(reply);
    if (segments.length === 0 && stickerIntents.length === 0) return;
    const stickerPacks =
      stickerIntents.length === 0
        ? []
        : await this.resolveStickerPacks(link.userId, conversation.characterId);
    await this.sendSegments(client, chatId, segments, stickerIntents, stickerPacks);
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
      channel: "telegram",
    });
    for await (const event of events) {
      if (event.type === "message.delta") reply += event.text;
      else if (event.type === "error") return event.message;
      else if (event.type === "message.done") break;
    }
    return reply;
  }

  private async sendText(client: TelegramClient, chatId: string, text: string): Promise<void> {
    const now = this.now();
    for (const chunk of splitMessageText(text)) {
      await this.enqueueOutbound(chatId, { kind: "text", text: chunk }, now);
    }
    await this.scheduleDrain(client);
  }

  private async sendSegments(
    client: TelegramClient,
    chatId: string,
    segments: readonly string[],
    stickerIntents: readonly string[],
    stickerPacks: readonly string[],
  ): Promise<void> {
    const capped =
      segments.length > MAX_CHAT_SEGMENTS
        ? [
            ...segments.slice(0, MAX_CHAT_SEGMENTS - 1),
            segments.slice(MAX_CHAT_SEGMENTS - 1).join("\n\n"),
          ]
        : segments;
    if (capped.length !== segments.length) {
      this.logger.debug(
        { chatId, segments: segments.length, limit: MAX_CHAT_SEGMENTS },
        "Telegram 回复分段超过上限，超出部分并入最后一段",
      );
    }
    const start = this.now();
    let index = 0;
    for (const segment of capped) {
      for (const chunk of splitMessageText(segment)) {
        await this.enqueueOutbound(
          chatId,
          { kind: "text", text: chunk },
          start + index * this.segmentDelayMs,
        );
        index += 1;
      }
    }
    const stickerFileIdsPromise = this.resolveStickerFileIds(chatId, stickerIntents, stickerPacks);
    await this.scheduleDrain(client);
    const textCount = index;
    this.armDrainTimers(client, start, 1, textCount);
    const stickerFileIds = await stickerFileIdsPromise;
    for (const stickerFileId of stickerFileIds) {
      await this.enqueueOutbound(
        chatId,
        { kind: "sticker", stickerFileId },
        start + index * this.segmentDelayMs,
      );
      index += 1;
    }
    if (stickerFileIds.length === 0) return;
    await this.scheduleDrain(client);
    this.armDrainTimers(client, start, textCount, index);
  }

  private armDrainTimers(client: TelegramClient, start: number, from: number, to: number): void {
    if (this.segmentDelayMs <= 0) return;
    for (let step = Math.max(1, from); step < to; step += 1) {
      const delay = Math.max(0, start + step * this.segmentDelayMs - this.now());
      const timer = setTimeout(() => {
        this.drainTimers.delete(timer);
        void this.scheduleDrain(client);
      }, delay);
      this.drainTimers.add(timer);
    }
  }

  private async resolveStickerPacks(ownerId: string, characterId: string): Promise<string[]> {
    const packs: string[] = [];
    try {
      const character = await this.characterService.get(ownerId, characterId);
      for (const pack of character.currentVersion.profile?.stickerPacks ?? []) {
        if (!packs.includes(pack)) packs.push(pack);
      }
    } catch (error) {
      this.logger.warn({ characterId, err: error }, "读取角色贴纸包失败，使用全局贴纸包");
    }
    if (this.stickerPack !== null && !packs.includes(this.stickerPack)) {
      packs.push(this.stickerPack);
    }
    return packs;
  }

  private async resolveStickerFileIds(
    chatId: string,
    intents: readonly string[],
    stickerPacks: readonly string[],
  ): Promise<string[]> {
    const catalog = this.stickerCatalog;
    const fileIds: string[] = [];
    if (catalog === null) return fileIds;
    for (const intent of intents.slice(0, MAX_STICKERS_PER_REPLY)) {
      const fileId = await catalog.resolve(intent, stickerPacks);
      if (fileId === null) {
        this.logger.debug({ chatId, intent }, "Telegram 贴纸意图未解析到贴纸，跳过");
        continue;
      }
      if (!fileIds.includes(fileId)) fileIds.push(fileId);
    }
    return fileIds;
  }

  private async enqueueOutbound(
    chatId: string,
    content: OutboundContent,
    scheduledAt: number,
  ): Promise<void> {
    await this.reliability.enqueueOutbound({
      id: this.ids.next(),
      chatId,
      kind: content.kind,
      text: content.kind === "text" ? content.text : "",
      stickerFileId: content.kind === "sticker" ? content.stickerFileId : null,
      replyToMessageId: null,
      status: "pending",
      attempts: 0,
      nextAttemptAt: new Date(scheduledAt),
      lastError: null,
      createdAt: new Date(scheduledAt),
      sentAt: null,
    });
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
      if (message.kind === "sticker") {
        if (message.stickerFileId === null) throw new Error("Telegram 外发贴纸缺少 file_id");
        await client.sendSticker({ chatId: message.chatId, fileId: message.stickerFileId });
      } else {
        try {
          await client.sendChatAction({ chatId: message.chatId, action: "typing" });
        } catch (error) {
          this.logger.debug(
            { chatId: message.chatId, err: error },
            "Telegram typing 指示发送失败，继续发送文本",
          );
        }
        await client.sendMessage({
          chatId: message.chatId,
          text: message.text,
          ...(message.replyToMessageId === null
            ? {}
            : { replyToMessageId: Number(message.replyToMessageId) }),
        });
      }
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
        error.code === 0
          ? "Telegram long polling 网络不可达，退避后重试（如所在网络需要代理，请配置 TELEGRAM_PROXY_URL 后重启）"
          : "Telegram long polling 失败，退避后重试",
      );
      await this.sleep(NETWORK_RETRY_MS, signal);
      return;
    }
    this.logger.warn({ err: error }, "Telegram long polling 异常，退避后重试");
    await this.sleep(NETWORK_RETRY_MS, signal);
  }
}
