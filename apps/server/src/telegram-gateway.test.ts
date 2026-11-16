import { randomUUID } from "node:crypto";
import type {
  CharacterDto,
  CharacterProfile,
  ChatStreamEvent,
  ConversationDto,
  CreateConversationInput,
} from "@secho/contracts";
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
  TelegramOutboundMessage,
} from "@secho/core";
import { TelegramApiError } from "@secho/telegram";
import type {
  GetUpdatesInput,
  SendChatActionInput,
  SendMessageInput,
  SendStickerInput,
  TelegramChat,
  TelegramMessage,
  TelegramStickerSet,
  TelegramUpdate,
  TelegramUser,
} from "@secho/telegram";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StickerCatalog } from "./telegram-sticker-catalog.ts";
import { TelegramGateway } from "./telegram-gateway.ts";
import type { TelegramGatewayLogger, TelegramGatewaySleep } from "./telegram-gateway.ts";

const TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";
const CHAT_ID = 100200300;
const OTHER_CHAT_ID = 100200301;
const STICKER_PACK = "secho_emotions";
const CHARACTER_PACK = "secho_emotions_character";
const SECOND_CHARACTER_PACK = "secho_books";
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
const BACKLOG_TEXT = "消息有点多，我慢慢来，你先等我一下";
const BUSY_TEXT = "对方正在回复，请稍候";

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const NEWER_CONVERSATION_ID = "00000000-0000-4000-8000-000000000002";
const CREATED_CONVERSATION_ID = "00000000-0000-4000-8000-000000000004";
const CHARACTER_A_ID = "00000000-0000-4000-8000-000000000101";
const CHARACTER_A_VERSION_ID = "00000000-0000-4000-8000-000000000102";
const CHARACTER_B_ID = "00000000-0000-4000-8000-000000000201";
const CHARACTER_B_VERSION_ID = "00000000-0000-4000-8000-000000000202";

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function createDeferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

class ScriptedTelegramClient {
  readonly script: Array<TelegramUpdate[] | TelegramApiError> = [];
  readonly getUpdatesCalls: GetUpdatesInput[] = [];
  readonly sent: SendMessageInput[] = [];
  readonly sendFailures: TelegramApiError[] = [];
  readonly actions: SendChatActionInput[] = [];
  readonly actionFailures: TelegramApiError[] = [];
  readonly stickers: SendStickerInput[] = [];
  readonly stickerFailures: TelegramApiError[] = [];
  readonly stickerSets = new Map<string, TelegramStickerSet>();
  readonly stickerSetCalls: string[] = [];
  readonly stickerSetFailures: TelegramApiError[] = [];

  async getUpdates(input: GetUpdatesInput = {}): Promise<TelegramUpdate[]> {
    this.getUpdatesCalls.push(input);
    const next = this.script.shift();
    if (next instanceof TelegramApiError) throw next;
    if (next !== undefined) return next;
    const signal = input.signal;
    if (signal === undefined) throw new Error("getUpdates 需要 signal");
    return new Promise<TelegramUpdate[]>((_resolve, reject) => {
      const onAbort = (): void => reject(new TelegramApiError(0, "请求已取消"));
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async sendMessage(input: SendMessageInput): Promise<TelegramMessage> {
    this.sent.push(input);
    const failure = this.sendFailures.shift();
    if (failure !== undefined) throw failure;
    return {
      message_id: this.sent.length,
      date: 0,
      chat: { id: Number(input.chatId), type: "private" },
    };
  }

  async sendChatAction(input: SendChatActionInput): Promise<void> {
    this.actions.push(input);
    const failure = this.actionFailures.shift();
    if (failure !== undefined) throw failure;
  }

  async sendSticker(input: SendStickerInput): Promise<TelegramMessage> {
    this.stickers.push(input);
    const failure = this.stickerFailures.shift();
    if (failure !== undefined) throw failure;
    return {
      message_id: this.stickers.length,
      date: 0,
      chat: { id: Number(input.chatId), type: "private" },
    };
  }

  async getStickerSet(name: string): Promise<TelegramStickerSet> {
    this.stickerSetCalls.push(name);
    const failure = this.stickerSetFailures.shift();
    if (failure !== undefined) throw failure;
    return this.stickerSets.get(name) ?? { name, stickers: [] };
  }

  async getMe(): Promise<TelegramUser> {
    throw new Error("测试未使用 getMe");
  }

  async setWebhook(): Promise<void> {
    throw new Error("测试未使用 setWebhook");
  }

  async deleteWebhook(): Promise<void> {
    throw new Error("测试未使用 deleteWebhook");
  }
}

interface RedeemCall {
  code: string;
  chatId: string;
  username: string | null;
}

interface SetActiveConversationCall {
  userId: string;
  linkId: string;
  conversationId: string | null;
}

class FakeLinkService {
  readonly links = new Map<string, TelegramLink>();
  readonly redeemCalls: RedeemCall[] = [];
  readonly revoked: Array<{ userId: string; linkId: string }> = [];
  readonly activeConversationCalls: SetActiveConversationCall[] = [];
  redeemFailure: Error | null = null;

  async redeem(code: string, chatId: string, username: string | null): Promise<TelegramLink> {
    this.redeemCalls.push({ code, chatId, username });
    if (this.redeemFailure !== null) throw this.redeemFailure;
    return {
      id: randomUUID(),
      userId: "user-1",
      chatId,
      username,
      status: "active",
      activeConversationId: null,
      linkedAt: new Date("2026-01-01T00:00:00.000Z"),
      revokedAt: null,
    };
  }

  async findByChatId(chatId: string): Promise<TelegramLink | null> {
    return this.links.get(chatId) ?? null;
  }

  async setActiveConversation(
    userId: string,
    linkId: string,
    conversationId: string | null,
  ): Promise<TelegramLink> {
    this.activeConversationCalls.push({ userId, linkId, conversationId });
    const link = [...this.links.values()].find((entry) => entry.id === linkId);
    if (link === undefined) throw new ChatServiceError("link_not_found", "Telegram 绑定不存在");
    link.activeConversationId = conversationId;
    return link;
  }

  async revoke(userId: string, linkId: string): Promise<void> {
    this.revoked.push({ userId, linkId });
  }
}

interface GetCharacterCall {
  ownerId: string;
  characterId: string;
}

class FakeCharacterService implements Pick<CharacterService, "list" | "get"> {
  readonly calls: string[] = [];
  readonly getCalls: GetCharacterCall[] = [];
  records: CharacterDto[] = [];
  getFailure: Error | null = null;

  async list(ownerId: string): Promise<CharacterDto[]> {
    this.calls.push(ownerId);
    return this.records;
  }

  async get(ownerId: string, characterId: string): Promise<CharacterDto> {
    this.getCalls.push({ ownerId, characterId });
    if (this.getFailure !== null) throw this.getFailure;
    const record = this.records.find((entry) => entry.id === characterId);
    if (record === undefined) throw new ChatServiceError("character_not_found", "角色不存在");
    return record;
  }
}

interface ConversationCreateCall {
  ownerId: string;
  input: CreateConversationInput;
}

class FakeConversationService implements Pick<ConversationService, "create"> {
  readonly calls: ConversationCreateCall[] = [];

  async create(ownerId: string, input: CreateConversationInput): Promise<ConversationDto> {
    this.calls.push({ ownerId, input });
    return {
      id: CREATED_CONVERSATION_ID,
      characterId: input.characterId,
      characterVersionId: CHARACTER_B_VERSION_ID,
      mode: "companion",
      title: null,
      activeLeafMessageId: null,
      lastMessageAt: null,
      lastMessagePreview: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    };
  }
}

type ChatSendInput = Parameters<ChatService["send"]>[0];

class FakeChat {
  readonly calls: ChatSendInput[] = [];
  readonly eventsByContent = new Map<string, ChatStreamEvent[]>();
  readonly failures: Error[] = [];
  readonly gates: Deferred[] = [];
  events: ChatStreamEvent[] = [];

  async *send(input: ChatSendInput): AsyncGenerator<ChatStreamEvent> {
    this.calls.push(input);
    const failure = this.failures.shift();
    if (failure !== undefined) throw failure;
    const gate = this.gates.shift();
    if (gate !== undefined) await gate.promise;
    const events = this.eventsByContent.get(input.content) ?? this.events;
    for (const event of events) yield event;
  }
}

type ConversationPreview = Awaited<ReturnType<ConversationRepository["listByOwnerWithPreview"]>>;

class FakeConversations {
  readonly calls: string[] = [];
  previews: ConversationPreview = [];

  async listByOwnerWithPreview(ownerId: string): Promise<ConversationPreview> {
    this.calls.push(ownerId);
    return this.previews;
  }
}

interface LogEntry {
  level: "debug" | "info" | "warn";
  context: Record<string, unknown>;
  message: string;
}

class FakeLogger implements TelegramGatewayLogger {
  readonly entries: LogEntry[] = [];

  debug(context: Record<string, unknown>, message: string): void {
    this.entries.push({ level: "debug", context, message });
  }

  info(context: Record<string, unknown>, message: string): void {
    this.entries.push({ level: "info", context, message });
  }

  warn(context: Record<string, unknown>, message: string): void {
    this.entries.push({ level: "warn", context, message });
  }
}

class FakeTelegramSettings {
  token: string | null;

  constructor(token: string | null) {
    this.token = token;
  }

  async getToken(): Promise<string | null> {
    return this.token;
  }
}

interface ClaimRecord {
  updateId: number;
  chatId: string;
}

interface FailureRecord {
  id: string;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string;
}

class FakeTelegramGatewayRepository implements TelegramGatewayRepository {
  readonly receipts = new Set<number>();
  readonly claims: ClaimRecord[] = [];
  readonly enqueued: TelegramOutboundMessage[] = [];
  readonly outbound: TelegramOutboundMessage[] = [];
  readonly failures: FailureRecord[] = [];
  readonly savedOffsets: number[] = [];
  offset: number | null;

  constructor(offset: number | null = null) {
    this.offset = offset;
  }

  async claimUpdate(updateId: number, chatId: string): Promise<boolean> {
    this.claims.push({ updateId, chatId });
    if (this.receipts.has(updateId)) return false;
    this.receipts.add(updateId);
    return true;
  }

  async getOffset(): Promise<number | null> {
    return this.offset;
  }

  async saveOffset(offset: number): Promise<void> {
    this.offset = offset;
    this.savedOffsets.push(offset);
  }

  async enqueueOutbound(message: TelegramOutboundMessage): Promise<void> {
    this.enqueued.push({ ...message });
    this.outbound.push({ ...message });
  }

  async listPendingOutbound(limit: number, now: Date): Promise<TelegramOutboundMessage[]> {
    return this.outbound
      .filter((message) => message.status === "pending" && message.nextAttemptAt <= now)
      .slice(0, limit);
  }

  async markOutboundSent(id: string, sentAt: Date): Promise<void> {
    const message = this.outbound.find((entry) => entry.id === id);
    if (message === undefined) return;
    message.status = "sent";
    message.sentAt = sentAt;
  }

  async markOutboundFailed(
    id: string,
    attempts: number,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<void> {
    const message = this.outbound.find((entry) => entry.id === id);
    if (message === undefined) return;
    message.attempts = attempts;
    message.nextAttemptAt = nextAttemptAt;
    message.lastError = lastError;
    this.failures.push({ id, attempts, nextAttemptAt, lastError });
  }
}

function createConversation(
  overrides: Partial<ConversationWithLastMessage> = {},
): ConversationWithLastMessage {
  return {
    id: CONVERSATION_ID,
    ownerId: "user-1",
    characterId: CHARACTER_A_ID,
    characterVersionId: CHARACTER_A_VERSION_ID,
    mode: "companion",
    title: "测试角色",
    activeLeafMessageId: null,
    memoryCursorMessageId: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastMessage: null,
    ...overrides,
  };
}

function createCharacter(
  id: string,
  name: string,
  currentVersionId: string,
  profile: CharacterProfile | null = null,
): CharacterDto {
  return {
    id,
    name,
    nickname: null,
    visibility: "private",
    currentVersion: {
      id: currentVersionId,
      version: 1,
      core: {
        description: "设定",
        personality: "",
        scenario: "",
        firstMessage: "",
        exampleDialogue: "",
      },
      profile,
      attributeWeights: {},
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function createProfile(stickerPacks: string[]): CharacterProfile {
  return { greetingVariants: [], quirks: [], exampleDialogues: [], stickerPacks };
}

function createLink(chatId = String(CHAT_ID)): TelegramLink {
  return {
    id: randomUUID(),
    userId: "user-1",
    chatId,
    username: "alice",
    status: "active",
    activeConversationId: null,
    linkedAt: new Date("2026-01-01T00:00:00.000Z"),
    revokedAt: null,
  };
}

function createUpdate(
  updateId: number,
  text: string | undefined,
  options: {
    chatId?: number;
    chatType?: string;
    username?: string | null;
    isBot?: boolean;
  } = {},
): TelegramUpdate {
  const chat: TelegramChat = { id: options.chatId ?? CHAT_ID, type: options.chatType ?? "private" };
  const from: TelegramUser = {
    id: 7,
    is_bot: options.isBot ?? false,
    first_name: "Alice",
    ...(options.username === null ? {} : { username: options.username ?? "alice" }),
  };
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      date: 0,
      chat,
      from,
      ...(text === undefined ? {} : { text }),
    },
  };
}

function delta(text: string): ChatStreamEvent {
  return { type: "message.delta", text };
}

function done(content: string): ChatStreamEvent {
  return {
    type: "message.done",
    message: {
      id: "00000000-0000-4000-8000-000000000010",
      conversationId: CONVERSATION_ID,
      parentId: null,
      senderType: "character",
      senderId: "00000000-0000-4000-8000-000000000011",
      content,
      promptSnapshotId: null,
      proactiveTriggerId: null,
      createdAt: "2026-01-01T00:00:01.000Z",
    },
    usage: { inputTokens: 10, outputTokens: 20, latencyMs: 30 },
  };
}

function streamError(message: string): ChatStreamEvent {
  return { type: "error", code: "llm_failed", message };
}

interface FixtureOptions {
  token?: string | null;
  storedOffset?: number | null;
  pollIntervalMs?: number;
  rateLimitMs?: number;
  outboundRetry?: number[];
  stopWaitMs?: number;
  segmentDelayMs?: number;
  realClock?: boolean;
  stickerPack?: string | null;
  stickerCatalog?: StickerCatalog;
}

const runningGateways: TelegramGateway[] = [];

function createFixture(options: FixtureOptions = {}) {
  const client = new ScriptedTelegramClient();
  const linkService = new FakeLinkService();
  const characterService = new FakeCharacterService();
  const conversationService = new FakeConversationService();
  const chat = new FakeChat();
  const conversations = new FakeConversations();
  const reliability = new FakeTelegramGatewayRepository(options.storedOffset ?? null);
  const logger = new FakeLogger();
  const settings = new FakeTelegramSettings(options.token === undefined ? TOKEN : options.token);
  const sleeps: number[] = [];
  const tokens: string[] = [];
  const clock = { value: 1_000_000 };
  let idCount = 0;
  const ids: IdGenerator = {
    next: () => {
      idCount += 1;
      return `00000000-0000-4000-8000-${String(idCount).padStart(12, "0")}`;
    },
  };
  const sleep: TelegramGatewaySleep = (milliseconds, signal) => {
    sleeps.push(milliseconds);
    clock.value += milliseconds;
    return new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, 0);
      if (signal.aborted) {
        finish();
        return;
      }
      signal.addEventListener("abort", finish, { once: true });
    });
  };
  const gateway = new TelegramGateway({
    getToken: () => settings.getToken(),
    linkService,
    characterService,
    conversationService,
    chat,
    conversations,
    reliability,
    ids,
    logger,
    clientFactory: (token) => {
      tokens.push(token);
      return client;
    },
    sleep,
    now: options.realClock === true ? () => Date.now() : () => clock.value,
    pollIntervalMs: options.pollIntervalMs ?? 1000,
    rateLimitMs: options.rateLimitMs ?? 2000,
    stopWaitMs: options.stopWaitMs ?? 200,
    stickerPack: options.stickerPack ?? null,
    ...(options.outboundRetry === undefined ? {} : { outboundRetry: options.outboundRetry }),
    ...(options.segmentDelayMs === undefined ? {} : { segmentDelayMs: options.segmentDelayMs }),
    ...(options.stickerCatalog === undefined ? {} : { stickerCatalog: options.stickerCatalog }),
  });
  runningGateways.push(gateway);
  return {
    gateway,
    client,
    linkService,
    characterService,
    conversationService,
    chat,
    conversations,
    reliability,
    logger,
    settings,
    sleeps,
    tokens,
    clock,
  };
}

function linkChat(
  fixture: ReturnType<typeof createFixture>,
  chatId = String(CHAT_ID),
): TelegramLink {
  const link = createLink(chatId);
  fixture.linkService.links.set(chatId, link);
  fixture.characterService.records = [
    createCharacter(CHARACTER_A_ID, "测试角色", CHARACTER_A_VERSION_ID),
  ];
  fixture.conversations.previews = [createConversation()];
  return link;
}

function setCharacterStickerPacks(
  fixture: ReturnType<typeof createFixture>,
  stickerPacks: string[],
): void {
  fixture.characterService.records = [
    createCharacter(
      CHARACTER_A_ID,
      "测试角色",
      CHARACTER_A_VERSION_ID,
      createProfile(stickerPacks),
    ),
  ];
}

afterEach(async () => {
  await Promise.all(runningGateways.splice(0).map((gateway) => gateway.stop()));
});

describe("TelegramGateway", () => {
  it("waits without a token and never creates a client", async () => {
    const fixture = createFixture({ token: null });
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.sleeps).toContain(5000));
    await fixture.gateway.stop();
    expect(fixture.tokens).toEqual([]);
    expect(fixture.client.getUpdatesCalls).toEqual([]);
  });

  it("starts polling once a token is saved at runtime", async () => {
    const fixture = createFixture({ token: null });
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.sleeps).toContain(5000));
    fixture.settings.token = TOKEN;
    fixture.client.script.push([createUpdate(1, "/help")]);
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.tokens).toEqual([TOKEN]);
    expect(fixture.client.getUpdatesCalls[0]?.timeoutSeconds).toBe(25);
  });

  it("restores the persisted update offset before polling", async () => {
    const fixture = createFixture({ storedOffset: 5 });
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.getUpdatesCalls).toHaveLength(1));
    expect(fixture.client.getUpdatesCalls[0]?.offset).toBe(5);
  });

  it("binds a chat with /start and never logs the token", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(1, "/start abc123")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.linkService.redeemCalls).toEqual([
      { code: "abc123", chatId: String(CHAT_ID), username: "alice" },
    ]);
    expect(fixture.client.sent[0]?.text).toBe(BIND_SUCCESS_TEXT);
    expect(fixture.reliability.enqueued[0]?.text).toBe(BIND_SUCCESS_TEXT);
    expect(JSON.stringify(fixture.logger.entries)).not.toContain(TOKEN);
  });

  it("replies with an invalid code hint when redeeming fails", async () => {
    const fixture = createFixture();
    fixture.linkService.redeemFailure = new ChatServiceError("invalid_bind_code", "绑定码无效");
    fixture.client.script.push([createUpdate(1, "/start ZZZZZZ")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(BIND_INVALID_TEXT);
  });

  it("guides /start without a code to the settings page", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(1, "/start")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(BIND_GUIDE_TEXT);
    expect(fixture.linkService.redeemCalls).toEqual([]);
  });

  it("answers /help and persists the offset past the handled batch", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(10, "/help"), createUpdate(12, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual([HELP_TEXT, HELP_TEXT]);
    await vi.waitFor(() => expect(fixture.client.getUpdatesCalls.length).toBeGreaterThan(1));
    expect(fixture.client.getUpdatesCalls[1]?.offset).toBe(13);
    expect(fixture.reliability.savedOffsets).toContain(13);
    expect(fixture.reliability.offset).toBe(13);
  });

  it("skips updates that were already claimed by update_id", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(5, "/help")], [createUpdate(5, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    await vi.waitFor(() => expect(fixture.reliability.claims).toHaveLength(2));
    expect(fixture.reliability.receipts.size).toBe(1);
    expect(fixture.client.sent).toHaveLength(1);
    expect(fixture.reliability.claims).toEqual([
      { updateId: 5, chatId: String(CHAT_ID) },
      { updateId: 5, chatId: String(CHAT_ID) },
    ]);
    expect(fixture.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "debug",
        context: { updateId: 5, chatId: String(CHAT_ID) },
      }),
    );
  });

  it("claims and ignores groups, bots, empty texts and message-less updates", async () => {
    const fixture = createFixture();
    fixture.client.script.push([
      createUpdate(1, "群里说话", { chatId: -100, chatType: "group" }),
      createUpdate(2, "bot 消息", { isBot: true }),
      createUpdate(3, undefined),
      { update_id: 9 },
    ]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.claims).toHaveLength(4));
    expect(fixture.reliability.claims.map((claim) => claim.chatId)).toEqual([
      "-100",
      String(CHAT_ID),
      String(CHAT_ID),
      "0",
    ]);
    expect(fixture.client.sent).toEqual([]);
    expect(fixture.chat.calls).toEqual([]);
    expect(fixture.linkService.redeemCalls).toEqual([]);
  });

  it("replies with a hint for unknown commands", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(1, "/unknown")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(UNKNOWN_COMMAND_TEXT);
    expect(fixture.reliability.enqueued[0]?.text).toBe(UNKNOWN_COMMAND_TEXT);
  });

  it("guides unbound chats to generate a bind code", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(1, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(BIND_GUIDE_TEXT);
    expect(fixture.chat.calls).toEqual([]);
  });

  it("replies in the latest conversation of the linked user", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.chat.events = [delta("你好"), delta("，世界"), done("你好，世界")];
    fixture.client.script.push([createUpdate(5, "最近好吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    const [call] = fixture.chat.calls;
    if (call === undefined) throw new Error("缺少聊天调用");
    expect(call.ownerId).toBe("user-1");
    expect(call.conversationId).toBe(CONVERSATION_ID);
    expect(call.content).toBe("最近好吗");
    expect(call.signal).toBeInstanceOf(AbortSignal);
    expect(fixture.conversations.calls).toEqual(["user-1"]);
    expect(fixture.client.sent[0]).toEqual({ chatId: String(CHAT_ID), text: "你好，世界" });
    expect(fixture.reliability.enqueued[0]?.text).toBe("你好，世界");
    expect(fixture.reliability.outbound[0]?.status).toBe("sent");
    expect(fixture.reliability.outbound[0]?.sentAt).toBeInstanceOf(Date);
  });

  it("sends the stream error message when generation fails", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.chat.events = [delta("半截"), streamError("生成回复失败，请重试")];
    fixture.client.script.push([createUpdate(5, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe("生成回复失败，请重试");
  });

  it("enqueues command replies through the outbox and marks them sent", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(1, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.outbound[0]?.status).toBe("sent"));
    const enqueued = fixture.reliability.enqueued[0];
    if (enqueued === undefined) throw new Error("缺少入队记录");
    expect(enqueued.id).toBe("00000000-0000-4000-8000-000000000001");
    expect(enqueued.chatId).toBe(String(CHAT_ID));
    expect(enqueued.text).toBe(HELP_TEXT);
    expect(enqueued.replyToMessageId).toBeNull();
    expect(enqueued.status).toBe("pending");
    expect(enqueued.attempts).toBe(0);
    expect(enqueued.lastError).toBeNull();
    expect(enqueued.sentAt).toBeNull();
    expect(enqueued.nextAttemptAt.getTime()).toBe(enqueued.createdAt.getTime());
    expect(fixture.reliability.outbound[0]?.sentAt).toBeInstanceOf(Date);
    expect(fixture.client.sent[0]).toEqual({ chatId: String(CHAT_ID), text: HELP_TEXT });
  });

  it("splits replies longer than the Telegram message limit into separate outbox messages", async () => {
    const fixture = createFixture({ segmentDelayMs: 0 });
    linkChat(fixture);
    const reply = `${"a".repeat(4096)}${"b".repeat(10)}`;
    fixture.chat.events = [delta("a".repeat(4096)), delta("b".repeat(10)), done(reply)];
    fixture.client.script.push([createUpdate(5, "长回复")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    await vi.waitFor(() =>
      expect(fixture.reliability.outbound.every((message) => message.status === "sent")).toBe(true),
    );
    expect(fixture.reliability.outbound.map((message) => message.text.length)).toEqual([4096, 10]);
    expect(fixture.reliability.outbound.map((message) => message.text).join("")).toBe(reply);
    expect(new Set(fixture.reliability.outbound.map((message) => message.id)).size).toBe(2);
    expect(fixture.client.sent.map((message) => message.text.length)).toEqual([4096, 10]);
    expect(fixture.client.sent.map((message) => message.text).join("")).toBe(reply);
    expect(fixture.client.sent.every((message) => message.parseMode === undefined)).toBe(true);
  });

  it("sends split segments as ordered outbox messages with a natural delay", async () => {
    const fixture = createFixture({ segmentDelayMs: 300 });
    linkChat(fixture);
    const reply = "（挥手）温水，你来了。<secho:split>（笑）<secho:split>面包给你。";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.enqueued).toHaveLength(2));
    const first = fixture.reliability.enqueued[0];
    const second = fixture.reliability.enqueued[1];
    if (first === undefined || second === undefined) throw new Error("缺少入队记录");
    expect(first.text).toBe("温水，你来了。");
    expect(second.text).toBe("面包给你。");
    expect(second.createdAt.getTime() - first.createdAt.getTime()).toBe(300);
    expect(second.nextAttemptAt.getTime() - first.nextAttemptAt.getTime()).toBe(300);
    expect(first.nextAttemptAt.getTime()).toBe(first.createdAt.getTime());
    expect(second.nextAttemptAt.getTime()).toBe(second.createdAt.getTime());
    expect(second.id > first.id).toBe(true);
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual([
      "温水，你来了。",
      "面包给你。",
    ]);
    expect(fixture.reliability.outbound.every((message) => message.status === "sent")).toBe(true);
  });

  it("keeps sending split segments while long polling is idle", async () => {
    const fixture = createFixture({ realClock: true, segmentDelayMs: 50 });
    linkChat(fixture);
    const reply = "第一段。<secho:split>第二段。";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual(["第一段。", "第二段。"]);
  });

  it("cleans action, sticker and emoji markers out of every segment without a sticker pack", async () => {
    const fixture = createFixture({ segmentDelayMs: 0 });
    linkChat(fixture);
    const reply = "（歪头）给你<secho:sticker:开心>一个抱抱。<secho:split>晚安<secho:emoji:🌙>。";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "晚安")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual([
      "给你一个抱抱。",
      "晚安🌙。",
    ]);
    expect(fixture.reliability.enqueued.map((message) => message.text)).toEqual([
      "给你一个抱抱。",
      "晚安🌙。",
    ]);
    expect(fixture.reliability.enqueued.map((message) => message.kind)).toEqual(["text", "text"]);
    expect(fixture.client.stickers).toEqual([]);
    expect(fixture.client.stickerSetCalls).toEqual([]);
    expect(fixture.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "debug",
        context: { chatId: String(CHAT_ID), intent: "开心" },
      }),
    );
  });

  it("delivers sticker intents after text segments with the configured sticker pack", async () => {
    const fixture = createFixture({ segmentDelayMs: 300, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [
        { file_id: "sticker-happy", emoji: "😄" },
        { file_id: "sticker-sad", emoji: "🥺" },
      ],
    });
    const reply = "太好了。<secho:split>真的吗？<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "好消息")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.enqueued).toHaveLength(3));
    const [first, second, sticker] = fixture.reliability.enqueued;
    if (first === undefined || second === undefined || sticker === undefined)
      throw new Error("缺少入队记录");
    expect(fixture.reliability.enqueued.map((message) => message.kind)).toEqual([
      "text",
      "text",
      "sticker",
    ]);
    expect(sticker.text).toBe("");
    expect(sticker.stickerFileId).toBe("sticker-happy");
    expect(second.createdAt.getTime() - first.createdAt.getTime()).toBe(300);
    expect(sticker.createdAt.getTime() - second.createdAt.getTime()).toBe(300);
    expect(sticker.nextAttemptAt.getTime()).toBe(sticker.createdAt.getTime());
    expect(fixture.client.stickerSetCalls).toEqual([STICKER_PACK]);
    await vi.waitFor(() =>
      expect(fixture.client.stickers).toEqual([
        { chatId: String(CHAT_ID), fileId: "sticker-happy" },
      ]),
    );
  });

  it("delivers the text before waiting for a slow sticker catalog", async () => {
    let release: (fileId: string | null) => void = () => undefined;
    const slowCatalog: StickerCatalog = {
      resolve: () =>
        new Promise<string | null>((resolve) => {
          release = resolve;
        }),
    };
    const fixture = createFixture({ stickerPack: STICKER_PACK, stickerCatalog: slowCatalog });
    linkChat(fixture);
    const reply = "先发文字<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe("先发文字");
    expect(fixture.client.stickers).toEqual([]);
    release("sticker-happy");
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.stickers[0]?.fileId).toBe("sticker-happy");
  });

  it("sends each duplicate intent once and caps stickers at two", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [
        { file_id: "sticker-happy", emoji: "😄" },
        { file_id: "sticker-sad", emoji: "🥺" },
        { file_id: "sticker-proud", emoji: "😏" },
      ],
    });
    const reply =
      "好<secho:sticker:开心><secho:sticker:开心><secho:sticker:委屈><secho:sticker:得意>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "好消息")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(2));
    expect(fixture.client.stickers.map((message) => message.fileId)).toEqual([
      "sticker-happy",
      "sticker-sad",
    ]);
    expect(
      fixture.reliability.enqueued.filter((message) => message.kind === "sticker"),
    ).toHaveLength(2);
  });

  it("skips sticker intents that are unknown or missing from the pack", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "sticker-happy", emoji: "😄" }],
    });
    const reply = "哈哈<secho:sticker:不存在><secho:sticker:委屈>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "好笑")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe("哈哈");
    expect(fixture.client.stickers).toEqual([]);
    expect(fixture.reliability.enqueued.map((message) => message.kind)).toEqual(["text"]);
    expect(fixture.client.stickerSetCalls).toEqual([STICKER_PACK]);
    expect(fixture.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "debug",
        context: { chatId: String(CHAT_ID), intent: "不存在" },
      }),
    );
    expect(fixture.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "debug",
        context: { chatId: String(CHAT_ID), intent: "委屈" },
      }),
    );
  });

  it("sends typing before text and never for stickers", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "sticker-happy", emoji: "😄" }],
    });
    const reply = "好的<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.outbound).toHaveLength(2));
    await vi.waitFor(() =>
      expect(fixture.reliability.outbound.every((message) => message.status === "sent")).toBe(true),
    );
    expect(fixture.client.sent).toHaveLength(1);
    expect(fixture.client.stickers).toHaveLength(1);
    expect(fixture.client.actions).toEqual([{ chatId: String(CHAT_ID), action: "typing" }]);
  });

  it("ignores typing failures and still sends the text", async () => {
    const fixture = createFixture();
    fixture.client.actionFailures.push(new TelegramApiError(0, "网络请求失败"));
    fixture.client.script.push([createUpdate(1, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(HELP_TEXT);
    expect(fixture.reliability.outbound[0]?.status).toBe("sent");
    expect(
      fixture.logger.entries.some(
        (entry) => entry.level === "debug" && entry.message.includes("typing"),
      ),
    ).toBe(true);
  });

  it("retries a failed sticker through the outbox", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "sticker-happy", emoji: "😄" }],
    });
    fixture.client.stickerFailures.push(new TelegramApiError(0, "网络请求失败"));
    const reply = "给你<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "你好")], [], [], []);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.failures).toHaveLength(1));
    expect(fixture.reliability.failures[0]?.lastError).toBe("网络请求失败");
    expect(fixture.client.sent).toHaveLength(1);
    const failed = fixture.reliability.outbound.find((message) => message.kind === "sticker");
    expect(failed?.attempts).toBe(1);
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(2));
    await vi.waitFor(() =>
      expect(
        fixture.reliability.outbound.find((message) => message.kind === "sticker")?.status,
      ).toBe("sent"),
    );
  });

  it("reuses the cached sticker set across replies", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "sticker-happy", emoji: "😄" }],
    });
    const reply = "好<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(1, "第一句"), createUpdate(2, "第二句")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(2));
    expect(fixture.client.stickerSetCalls).toEqual([STICKER_PACK]);
  });

  it("retries a failed sticker set lookup on the next reply", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "sticker-happy", emoji: "😄" }],
    });
    fixture.client.stickerSetFailures.push(new TelegramApiError(0, "网络请求失败"));
    const reply = "好<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(1, "第一句"), createUpdate(2, "第二句")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.stickerSetCalls).toEqual([STICKER_PACK, STICKER_PACK]);
    expect(
      fixture.logger.entries.some(
        (entry) => entry.level === "warn" && entry.context.pack === STICKER_PACK,
      ),
    ).toBe(true);
  });

  it("uses an injected sticker catalog", async () => {
    const injectedCatalog: StickerCatalog = {
      resolve: async (intent) => (intent === "开心" ? "injected-file" : null),
    };
    const fixture = createFixture({
      segmentDelayMs: 0,
      stickerPack: STICKER_PACK,
      stickerCatalog: injectedCatalog,
    });
    linkChat(fixture);
    const reply = "嗨<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.stickers[0]?.fileId).toBe("injected-file");
    expect(fixture.client.stickerSetCalls).toEqual([]);
  });

  it("prefers the character sticker pack over the global pack", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    setCharacterStickerPacks(fixture, [CHARACTER_PACK]);
    fixture.client.stickerSets.set(CHARACTER_PACK, {
      name: CHARACTER_PACK,
      stickers: [{ file_id: "character-happy", emoji: "😄" }],
    });
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "global-happy", emoji: "😄" }],
    });
    const reply = "好<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "好消息")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.stickers[0]?.fileId).toBe("character-happy");
    expect(fixture.client.stickerSetCalls).toEqual([CHARACTER_PACK]);
    expect(fixture.characterService.getCalls).toEqual([
      { ownerId: "user-1", characterId: CHARACTER_A_ID },
    ]);
  });

  it("falls back to the global pack when the character profile has no sticker packs", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    setCharacterStickerPacks(fixture, []);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "global-happy", emoji: "😄" }],
    });
    const reply = "好<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "好消息")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.stickers[0]?.fileId).toBe("global-happy");
    expect(fixture.client.stickerSetCalls).toEqual([STICKER_PACK]);
  });

  it("falls back to the global pack when the character has no profile", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "global-happy", emoji: "😄" }],
    });
    const reply = "好<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "好消息")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.stickers[0]?.fileId).toBe("global-happy");
    expect(fixture.client.stickerSetCalls).toEqual([STICKER_PACK]);
  });

  it("uses the next character pack when the first pack lacks the emoji", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    setCharacterStickerPacks(fixture, [CHARACTER_PACK, SECOND_CHARACTER_PACK]);
    fixture.client.stickerSets.set(CHARACTER_PACK, {
      name: CHARACTER_PACK,
      stickers: [{ file_id: "character-proud", emoji: "😏" }],
    });
    fixture.client.stickerSets.set(SECOND_CHARACTER_PACK, {
      name: SECOND_CHARACTER_PACK,
      stickers: [{ file_id: "second-sad", emoji: "🥺" }],
    });
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "global-sad", emoji: "🥺" }],
    });
    const reply = "委屈<secho:sticker:委屈>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "怎么了")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.stickers[0]?.fileId).toBe("second-sad");
    expect(fixture.client.stickerSetCalls).toEqual([CHARACTER_PACK, SECOND_CHARACTER_PACK]);
  });

  it("dedupes repeated packs and appends the global pack last", async () => {
    const packsSeen: string[][] = [];
    const injectedCatalog: StickerCatalog = {
      resolve: async (intent, packs) => {
        packsSeen.push([...packs]);
        return intent === "开心" ? "injected-file" : null;
      },
    };
    const fixture = createFixture({
      segmentDelayMs: 0,
      stickerPack: STICKER_PACK,
      stickerCatalog: injectedCatalog,
    });
    linkChat(fixture);
    setCharacterStickerPacks(fixture, ["pack_a", "pack_b", "pack_a"]);
    const reply = "好<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "好消息")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(packsSeen).toEqual([["pack_a", "pack_b", STICKER_PACK]]);
  });

  it("keeps sending text when the character lookup fails and falls back to the global pack", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.characterService.getFailure = new ChatServiceError("character_not_found", "角色不存在");
    fixture.client.stickerSets.set(STICKER_PACK, {
      name: STICKER_PACK,
      stickers: [{ file_id: "global-happy", emoji: "😄" }],
    });
    const reply = "没事<secho:sticker:开心>";
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.stickers).toHaveLength(1));
    expect(fixture.client.sent.map((message) => message.text)).toEqual(["没事"]);
    expect(fixture.client.stickers[0]?.fileId).toBe("global-happy");
    expect(fixture.client.stickerSetCalls).toEqual([STICKER_PACK]);
    expect(
      fixture.logger.entries.some(
        (entry) => entry.level === "warn" && entry.context.characterId === CHARACTER_A_ID,
      ),
    ).toBe(true);
  });

  it("does not read the character profile for replies without sticker intents", async () => {
    const fixture = createFixture({ segmentDelayMs: 0, stickerPack: STICKER_PACK });
    linkChat(fixture);
    fixture.chat.events = [delta("今天吃什么？"), done("今天吃什么？")];
    fixture.client.script.push([createUpdate(5, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.characterService.getCalls).toEqual([]);
  });

  it("sends a reply without split markers as a single outbox message", async () => {
    const fixture = createFixture({ segmentDelayMs: 0 });
    linkChat(fixture);
    fixture.chat.events = [delta("今天吃什么？"), done("今天吃什么？")];
    fixture.client.script.push([createUpdate(5, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.reliability.enqueued).toHaveLength(1);
    expect(fixture.reliability.enqueued[0]?.text).toBe("今天吃什么？");
  });

  it("sends nothing when the reply only contains action text", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.chat.events = [delta("（微笑）"), done("（微笑）")];
    fixture.client.script.push([createUpdate(5, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.sleeps).toContain(1000));
    expect(fixture.reliability.enqueued).toEqual([]);
    expect(fixture.client.sent).toEqual([]);
  });

  it("merges split segments beyond the eighth into the last message", async () => {
    const fixture = createFixture({ segmentDelayMs: 0 });
    linkChat(fixture);
    const reply = Array.from({ length: 10 }, (_, index) => `第${String(index + 1)}段`).join(
      "<secho:split>",
    );
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "长回复")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(8));
    expect(fixture.reliability.enqueued.map((message) => message.text)).toEqual([
      "第1段",
      "第2段",
      "第3段",
      "第4段",
      "第5段",
      "第6段",
      "第7段",
      "第8段\n\n第9段\n\n第10段",
    ]);
  });

  it("keeps Telegram length chunking inside each split segment", async () => {
    const fixture = createFixture({ segmentDelayMs: 0 });
    linkChat(fixture);
    const long = "a".repeat(4097);
    const reply = `${long}<secho:split>第二段`;
    fixture.chat.events = [delta(reply), done(reply)];
    fixture.client.script.push([createUpdate(5, "长回复")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(3));
    expect(fixture.reliability.enqueued.map((message) => message.text.length)).toEqual([
      4096, 1, 3,
    ]);
    expect(fixture.reliability.enqueued.map((message) => message.text).join("")).toBe(
      `${long}第二段`,
    );
    expect(fixture.client.sent.map((message) => message.text).join("")).toBe(`${long}第二段`);
  });

  it("answers a busy conversation with a single busy hint", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.chat.failures.push(new ChatServiceError("conversation_busy", "会话正在生成"));
    fixture.client.script.push([createUpdate(5, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(BUSY_TEXT);
    expect(fixture.reliability.enqueued.map((message) => message.text)).toEqual([BUSY_TEXT]);
  });

  it("tells the user to create a conversation first when none exists", async () => {
    const fixture = createFixture();
    fixture.linkService.links.set(String(CHAT_ID), createLink());
    fixture.conversations.previews = [];
    fixture.client.script.push([createUpdate(5, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(NO_CONVERSATION_TEXT);
    expect(fixture.chat.calls).toEqual([]);
  });

  it("guides unbound chats to bind before routing commands", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(1, "/who"), createUpdate(2, "/characters")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual([
      BIND_GUIDE_TEXT,
      BIND_GUIDE_TEXT,
    ]);
    expect(fixture.characterService.calls).toEqual([]);
  });

  it("lists characters and marks the character of the active conversation", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    link.activeConversationId = CONVERSATION_ID;
    fixture.characterService.records = [
      createCharacter(CHARACTER_A_ID, "八奈见杏菜", CHARACTER_A_VERSION_ID),
      createCharacter(CHARACTER_B_ID, "小满", CHARACTER_B_VERSION_ID),
    ];
    fixture.client.script.push([createUpdate(1, "/characters")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    const text = "角色列表：\n1. 八奈见杏菜 ← 当前会话\n2. 小满";
    expect(fixture.client.sent[0]?.text).toBe(text);
    expect(fixture.reliability.enqueued[0]?.text).toBe(text);
    expect(fixture.characterService.calls).toEqual(["user-1"]);
  });

  it("tells the user to create a character on /characters when none exists", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.characterService.records = [];
    fixture.client.script.push([createUpdate(1, "/characters")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(NO_CHARACTERS_TEXT);
  });

  it("lists recent conversations with character names and truncated previews", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.conversations.previews = [
      createConversation({
        id: NEWER_CONVERSATION_ID,
        characterId: CHARACTER_B_ID,
        title: "小满",
        lastMessage: {
          createdAt: new Date("2026-01-02T00:00:00.000Z"),
          preview: "预览".repeat(15),
        },
      }),
      createConversation({ id: CONVERSATION_ID, characterId: CHARACTER_A_ID }),
    ];
    fixture.characterService.records = [
      createCharacter(CHARACTER_A_ID, "八奈见杏菜", CHARACTER_A_VERSION_ID),
      createCharacter(CHARACTER_B_ID, "小满", CHARACTER_B_VERSION_ID),
    ];
    fixture.client.script.push([createUpdate(1, "/chat")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(
      `最近会话：\n1. 小满 — ${"预览".repeat(10)}…\n2. 八奈见杏菜 — 还没有消息`,
    );
  });

  it("switches to the selected conversation on /chat and sends later text there", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    fixture.conversations.previews = [
      createConversation({ id: NEWER_CONVERSATION_ID, characterId: CHARACTER_A_ID }),
      createConversation({ id: CONVERSATION_ID, characterId: CHARACTER_B_ID, title: "小满" }),
    ];
    fixture.characterService.records = [
      createCharacter(CHARACTER_A_ID, "八奈见杏菜", CHARACTER_A_VERSION_ID),
      createCharacter(CHARACTER_B_ID, "小满", CHARACTER_B_VERSION_ID),
    ];
    fixture.chat.events = [delta("在的"), done("在的")];
    fixture.client.script.push([createUpdate(1, "/chat 2"), createUpdate(2, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.linkService.activeConversationCalls).toEqual([
      { userId: "user-1", linkId: link.id, conversationId: CONVERSATION_ID },
    ]);
    expect(fixture.client.sent[0]?.text).toBe("现在和「小满」聊天");
    expect(fixture.chat.calls[0]?.conversationId).toBe(CONVERSATION_ID);
    expect(fixture.client.sent[1]?.text).toBe("在的");
  });

  it("rejects /chat indexes that are invalid or out of range", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.characterService.records = [
      createCharacter(CHARACTER_A_ID, "八奈见杏菜", CHARACTER_A_VERSION_ID),
    ];
    fixture.client.script.push([createUpdate(1, "/chat 5"), createUpdate(2, "/chat x")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual([
      CHAT_RANGE_TEXT,
      CHAT_USAGE_TEXT,
    ]);
    expect(fixture.linkService.activeConversationCalls).toEqual([]);
  });

  it("guides /chat to start a conversation when none exists", async () => {
    const fixture = createFixture();
    fixture.linkService.links.set(String(CHAT_ID), createLink());
    fixture.conversations.previews = [];
    fixture.client.script.push([createUpdate(1, "/chat")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(NO_CONVERSATION_TEXT);
  });

  it("creates a conversation for the selected character on /new and routes later text there", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    fixture.conversations.previews = [
      createConversation({
        id: CREATED_CONVERSATION_ID,
        characterId: CHARACTER_B_ID,
        title: "小满",
      }),
    ];
    fixture.characterService.records = [
      createCharacter(CHARACTER_A_ID, "八奈见杏菜", CHARACTER_A_VERSION_ID),
      createCharacter(CHARACTER_B_ID, "小满", CHARACTER_B_VERSION_ID),
    ];
    fixture.chat.events = [delta("欢迎回来"), done("欢迎回来")];
    fixture.client.script.push([createUpdate(1, "/new 2"), createUpdate(2, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.conversationService.calls).toEqual([
      { ownerId: "user-1", input: { characterId: CHARACTER_B_ID } },
    ]);
    expect(fixture.linkService.activeConversationCalls).toEqual([
      { userId: "user-1", linkId: link.id, conversationId: CREATED_CONVERSATION_ID },
    ]);
    expect(fixture.client.sent[0]?.text).toBe("已开始和「小满」的新对话");
    expect(fixture.chat.calls[0]?.conversationId).toBe(CREATED_CONVERSATION_ID);
    expect(fixture.client.sent[1]?.text).toBe("欢迎回来");
  });

  it("guides /new to the character list for missing or out-of-range indexes", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.characterService.records = [
      createCharacter(CHARACTER_A_ID, "八奈见杏菜", CHARACTER_A_VERSION_ID),
    ];
    fixture.client.script.push([createUpdate(1, "/new 3"), createUpdate(2, "/new")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual([
      NEW_RANGE_TEXT,
      NEW_USAGE_TEXT,
    ]);
    expect(fixture.conversationService.calls).toEqual([]);
  });

  it("tells the user to create a character on /new when none exists", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.characterService.records = [];
    fixture.client.script.push([createUpdate(1, "/new 1")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(NO_CHARACTERS_TEXT);
    expect(fixture.conversationService.calls).toEqual([]);
  });

  it("reports the character of the active conversation on /who", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    link.activeConversationId = CONVERSATION_ID;
    fixture.characterService.records = [
      createCharacter(CHARACTER_A_ID, "八奈见杏菜", CHARACTER_A_VERSION_ID),
    ];
    fixture.client.script.push([createUpdate(1, "/who")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe("当前和「八奈见杏菜」聊天");
  });

  it("prompts on /who when no active conversation is selected", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.client.script.push([createUpdate(1, "/who")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(NO_ACTIVE_CONVERSATION_TEXT);
    expect(fixture.characterService.calls).toEqual([]);
  });

  it("clears a stale active conversation on /who", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    link.activeConversationId = NEWER_CONVERSATION_ID;
    fixture.client.script.push([createUpdate(1, "/who")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe(NO_ACTIVE_CONVERSATION_TEXT);
    expect(fixture.linkService.activeConversationCalls).toEqual([
      { userId: "user-1", linkId: link.id, conversationId: null },
    ]);
  });

  it("keeps using the active conversation when a newer conversation exists", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    fixture.conversations.previews = [
      createConversation({ id: NEWER_CONVERSATION_ID }),
      createConversation({ id: CONVERSATION_ID }),
    ];
    link.activeConversationId = CONVERSATION_ID;
    fixture.chat.events = [delta("好的"), done("好的")];
    fixture.client.script.push([createUpdate(1, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.chat.calls[0]?.conversationId).toBe(CONVERSATION_ID);
    expect(fixture.linkService.activeConversationCalls).toEqual([]);
  });

  it("clears an active conversation that is not owned by the user and falls back to the latest", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    link.activeConversationId = CREATED_CONVERSATION_ID;
    fixture.chat.events = [delta("你好呀"), done("你好呀")];
    fixture.client.script.push([createUpdate(1, "在吗")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.linkService.activeConversationCalls).toEqual([
      { userId: "user-1", linkId: link.id, conversationId: null },
    ]);
    expect(fixture.chat.calls[0]?.conversationId).toBe(CONVERSATION_ID);
    expect(fixture.client.sent[0]?.text).toBe("你好呀");
    expect(
      fixture.logger.entries.some(
        (entry) =>
          entry.level === "info" && entry.context.conversationId === CREATED_CONVERSATION_ID,
      ),
    ).toBe(true);
  });

  it("runs messages of the same chat serially in arrival order", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.chat.eventsByContent.set("第一句", [delta("回1"), done("回1")]);
    fixture.chat.eventsByContent.set("第二句", [delta("回2"), done("回2")]);
    const gate = createDeferred();
    fixture.chat.gates.push(gate);
    fixture.client.script.push([createUpdate(1, "第一句"), createUpdate(2, "第二句")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.chat.calls).toHaveLength(1));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(fixture.chat.calls).toHaveLength(1);
    expect(fixture.client.sent).toEqual([]);
    gate.resolve();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.chat.calls.map((call) => call.content)).toEqual(["第一句", "第二句"]);
    expect(fixture.client.sent.map((message) => message.text)).toEqual(["回1", "回2"]);
  });

  it("queues messages inside the rate limit window instead of dropping them", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.chat.eventsByContent.set("第一句", [delta("回1"), done("回1")]);
    fixture.chat.eventsByContent.set("第二句", [delta("回2"), done("回2")]);
    fixture.client.script.push([createUpdate(1, "第一句"), createUpdate(2, "第二句")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.chat.calls.map((call) => call.content)).toEqual(["第一句", "第二句"]);
    expect(fixture.client.sent.map((message) => message.text)).toEqual(["回1", "回2"]);
    expect(fixture.sleeps).toContain(2000);
  });

  it("processes a queued message without extra delay once the rate limit window passed", async () => {
    const fixture = createFixture({ pollIntervalMs: 3000 });
    linkChat(fixture);
    fixture.chat.eventsByContent.set("第一句", [delta("回1"), done("回1")]);
    fixture.chat.eventsByContent.set("第二句", [delta("回2"), done("回2")]);
    fixture.client.script.push([createUpdate(1, "第一句")], [createUpdate(2, "第二句")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.chat.calls.map((call) => call.content)).toEqual(["第一句", "第二句"]);
    expect(fixture.sleeps.filter((milliseconds) => milliseconds === 2000)).toEqual([]);
  });

  it("shows the backlog hint only once while keeping at most five replies queued", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    fixture.chat.events = [delta("收到"), done("收到")];
    const gate = createDeferred();
    fixture.chat.gates.push(gate);
    fixture.client.script.push([
      createUpdate(1, "m1"),
      createUpdate(2, "m2"),
      createUpdate(3, "m3"),
      createUpdate(4, "m4"),
      createUpdate(5, "m5"),
      createUpdate(6, "m6"),
      createUpdate(7, "m7"),
    ]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.chat.calls).toHaveLength(1));
    gate.resolve();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(6));
    expect(fixture.chat.calls).toHaveLength(5);
    expect(
      fixture.reliability.outbound.filter((message) => message.text === BACKLOG_TEXT),
    ).toHaveLength(1);
    expect(fixture.client.sent.filter((message) => message.text === BACKLOG_TEXT)).toHaveLength(1);
    expect(fixture.client.sent.at(-1)?.text).toBe(BACKLOG_TEXT);
  });

  it("processes different chats independently", async () => {
    const fixture = createFixture();
    linkChat(fixture);
    linkChat(fixture, String(OTHER_CHAT_ID));
    fixture.chat.eventsByContent.set("a", [delta("回A"), done("回A")]);
    fixture.chat.eventsByContent.set("b", [delta("回B"), done("回B")]);
    const gate = createDeferred();
    fixture.chat.gates.push(gate);
    fixture.client.script.push([
      createUpdate(1, "a"),
      createUpdate(2, "b", { chatId: OTHER_CHAT_ID }),
    ]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.chat.calls).toHaveLength(2);
    expect(fixture.client.sent[0]?.text).toBe("回B");
    gate.resolve();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual(["回B", "回A"]);
  });

  it("caps each outbound drain round at twenty messages", async () => {
    const fixture = createFixture();
    const now = new Date(1_000_000);
    for (let index = 0; index < 25; index += 1) {
      fixture.reliability.outbound.push({
        id: `outbound-${String(index)}`,
        chatId: String(CHAT_ID),
        kind: "text",
        text: `消息${String(index)}`,
        stickerFileId: null,
        replyToMessageId: null,
        status: "pending",
        attempts: 0,
        nextAttemptAt: now,
        lastError: null,
        createdAt: now,
        sentAt: null,
      });
    }
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(20));
    expect(
      fixture.reliability.outbound.filter((message) => message.status === "sent"),
    ).toHaveLength(20);
    expect(
      fixture.reliability.outbound.filter((message) => message.status === "pending"),
    ).toHaveLength(5);
  });

  it("retries a failed outbound message after the backoff delay", async () => {
    const fixture = createFixture();
    fixture.client.sendFailures.push(new TelegramApiError(0, "网络请求失败"));
    fixture.client.script.push([createUpdate(1, "/help")], [], [], []);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.outbound[0]?.status).toBe("sent"));
    const [failure] = fixture.reliability.failures;
    if (failure === undefined) throw new Error("缺少失败记录");
    expect(failure.attempts).toBe(1);
    expect(failure.lastError).toBe("网络请求失败");
    const createdAt = fixture.reliability.enqueued[0]?.createdAt.getTime() ?? 0;
    expect(failure.nextAttemptAt.getTime() - createdAt).toBe(4000);
    expect(fixture.reliability.outbound[0]?.attempts).toBe(1);
    expect(fixture.reliability.outbound[0]?.sentAt).toBeInstanceOf(Date);
  });

  it("uses the configured outbound retry schedule", async () => {
    const fixture = createFixture({ outboundRetry: [7000] });
    fixture.client.sendFailures.push(new TelegramApiError(0, "网络请求失败"));
    fixture.client.script.push([createUpdate(1, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.failures).toHaveLength(1));
    const createdAt = fixture.reliability.enqueued[0]?.createdAt.getTime() ?? 0;
    expect(fixture.reliability.failures[0]?.nextAttemptAt.getTime()).toBe(createdAt + 7000);
  });

  it("respects 429 retry_after for outbound messages", async () => {
    const fixture = createFixture();
    fixture.client.sendFailures.push(new TelegramApiError(429, "Too Many Requests", 7));
    fixture.client.script.push([createUpdate(1, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.failures).toHaveLength(1));
    const createdAt = fixture.reliability.enqueued[0]?.createdAt.getTime() ?? 0;
    expect(fixture.reliability.failures[0]?.nextAttemptAt.getTime()).toBe(createdAt + 7000);
    expect(fixture.reliability.failures[0]?.attempts).toBe(1);
    expect(fixture.reliability.outbound[0]?.status).toBe("pending");
  });

  it("backs off outbound messages for 60 seconds on 401 and 403", async () => {
    const fixture = createFixture();
    fixture.client.sendFailures.push(new TelegramApiError(403, "Forbidden: bot was blocked"));
    fixture.client.script.push([createUpdate(1, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.failures).toHaveLength(1));
    const createdAt = fixture.reliability.enqueued[0]?.createdAt.getTime() ?? 0;
    expect(fixture.reliability.failures[0]?.nextAttemptAt.getTime()).toBe(createdAt + 60_000);
  });

  it("truncates outbound failure reasons and keeps the token out of logs", async () => {
    const fixture = createFixture();
    fixture.client.sendFailures.push(new TelegramApiError(500, `${TOKEN} ${"x".repeat(600)}`));
    fixture.client.script.push([createUpdate(1, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.failures).toHaveLength(1));
    const lastError = fixture.reliability.failures[0]?.lastError ?? "";
    expect(lastError).toHaveLength(300);
    expect(lastError).not.toContain(TOKEN);
    expect(lastError.startsWith("[redacted]")).toBe(true);
    expect(fixture.logger.entries.filter((entry) => entry.level === "warn").length).toBeGreaterThan(
      0,
    );
    expect(JSON.stringify(fixture.logger.entries)).not.toContain(TOKEN);
  });

  it("keeps other outbound messages moving when one fails", async () => {
    const fixture = createFixture();
    fixture.client.sendFailures.push(new TelegramApiError(0, "网络请求失败"));
    fixture.client.script.push([createUpdate(1, "/help"), createUpdate(2, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.outbound).toHaveLength(2));
    await vi.waitFor(() => expect(fixture.reliability.outbound[1]?.status).toBe("sent"));
    expect(fixture.reliability.outbound[0]?.status).toBe("pending");
    expect(fixture.reliability.failures).toHaveLength(1);
    expect(fixture.client.sent).toHaveLength(2);
  });

  it("backs off on 429 and keeps polling", async () => {
    const fixture = createFixture();
    fixture.client.script.push(
      new TelegramApiError(429, "Too Many Requests: retry after 7", 7),
      [createUpdate(1, "/help")],
      [createUpdate(2, "/help")],
    );
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.sleeps).toContain(7000);
  });

  it("backs off on invalid tokens and network errors without crashing", async () => {
    const fixture = createFixture();
    fixture.client.script.push(
      new TelegramApiError(401, "Unauthorized"),
      new TelegramApiError(403, "Forbidden: bot was blocked by the user"),
      new TelegramApiError(0, "网络请求失败"),
      [createUpdate(1, "/help")],
    );
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.sleeps).toContain(60_000);
    expect(fixture.sleeps).toContain(2000);
    expect(fixture.client.sent[0]?.text).toBe(HELP_TEXT);
  });

  it("revokes the link on /unbind", async () => {
    const fixture = createFixture();
    const link = linkChat(fixture);
    fixture.client.script.push([createUpdate(1, "/unbind")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.linkService.revoked).toEqual([{ userId: "user-1", linkId: link.id }]);
    expect(fixture.client.sent[0]?.text).toBe(UNBIND_SUCCESS_TEXT);
  });

  it("starts and stops idempotently while aborting in-flight polling", async () => {
    const fixture = createFixture();
    fixture.gateway.start();
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.getUpdatesCalls).toHaveLength(1));
    await fixture.gateway.stop();
    await fixture.gateway.stop();
    expect(fixture.client.getUpdatesCalls).toHaveLength(1);
    expect(
      fixture.logger.entries.filter((entry) => entry.message.includes("网关已停止")),
    ).toHaveLength(1);
  });

  it("lets queued chat work finish during stop and keeps its reply in the outbox", async () => {
    const fixture = createFixture({ stopWaitMs: 1000 });
    linkChat(fixture);
    fixture.chat.events = [delta("收到"), done("收到")];
    const gate = createDeferred();
    fixture.chat.gates.push(gate);
    fixture.client.script.push([createUpdate(1, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.chat.calls).toHaveLength(1));
    const stopping = fixture.gateway.stop();
    gate.resolve();
    await stopping;
    expect(fixture.client.sent).toEqual([]);
    expect(fixture.reliability.outbound).toHaveLength(1);
    expect(fixture.reliability.outbound[0]?.text).toBe("收到");
    expect(fixture.reliability.outbound[0]?.status).toBe("pending");
  });

  it("stops without hanging while a chat generation is still in flight", async () => {
    const fixture = createFixture({ stopWaitMs: 20 });
    linkChat(fixture);
    fixture.chat.events = [delta("收到"), done("收到")];
    const gate = createDeferred();
    fixture.chat.gates.push(gate);
    fixture.client.script.push([createUpdate(1, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.chat.calls).toHaveLength(1));
    const startedAt = Date.now();
    await fixture.gateway.stop();
    expect(Date.now() - startedAt).toBeLessThan(2000);
    gate.resolve();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(fixture.client.sent).toEqual([]);
    expect(
      fixture.logger.entries.filter((entry) => entry.message.includes("网关已停止")),
    ).toHaveLength(1);
  });
});
