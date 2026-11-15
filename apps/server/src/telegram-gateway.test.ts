import { randomUUID } from "node:crypto";
import type { ChatStreamEvent } from "@secho/contracts";
import { ChatServiceError } from "@secho/core";
import type {
  ChatService,
  ConversationRepository,
  ConversationWithLastMessage,
  IdGenerator,
  TelegramGatewayRepository,
  TelegramLink,
  TelegramOutboundMessage,
} from "@secho/core";
import { TelegramApiError } from "@secho/telegram";
import type {
  GetUpdatesInput,
  SendMessageInput,
  TelegramChat,
  TelegramMessage,
  TelegramUpdate,
  TelegramUser,
} from "@secho/telegram";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TelegramGateway } from "./telegram-gateway.ts";
import type { TelegramGatewayLogger, TelegramGatewaySleep } from "./telegram-gateway.ts";

const TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";
const CHAT_ID = 100200300;
const OTHER_CHAT_ID = 100200301;
const BIND_GUIDE_TEXT = "请在 Web 设置页生成绑定码后发送 /start 绑定码。";
const BIND_SUCCESS_TEXT = "绑定成功，你们最近的对话已接上。直接发消息即可。";
const BIND_INVALID_TEXT = "绑定码无效或已过期，请在 Web 设置页重新生成。";
const HELP_TEXT = "发送文字即可和角色聊天；/unbind 解除绑定。";
const UNBIND_SUCCESS_TEXT = "已解除绑定。";
const NO_CONVERSATION_TEXT = "先在 Web 创建角色并开始对话。";
const BACKLOG_TEXT = "消息有点多，我慢慢来，你先等我一下";
const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";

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

class FakeLinkService {
  readonly links = new Map<string, TelegramLink>();
  readonly redeemCalls: RedeemCall[] = [];
  readonly revoked: Array<{ userId: string; linkId: string }> = [];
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
      linkedAt: new Date("2026-01-01T00:00:00.000Z"),
      revokedAt: null,
    };
  }

  async findByChatId(chatId: string): Promise<TelegramLink | null> {
    return this.links.get(chatId) ?? null;
  }

  async revoke(userId: string, linkId: string): Promise<void> {
    this.revoked.push({ userId, linkId });
  }
}

type ChatSendInput = Parameters<ChatService["send"]>[0];

class FakeChat {
  readonly calls: ChatSendInput[] = [];
  readonly eventsByContent = new Map<string, ChatStreamEvent[]>();
  readonly gates: Deferred[] = [];
  events: ChatStreamEvent[] = [];

  async *send(input: ChatSendInput): AsyncIterable<ChatStreamEvent> {
    this.calls.push(input);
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

function createConversation(): ConversationWithLastMessage {
  return {
    id: CONVERSATION_ID,
    ownerId: "user-1",
    characterId: "00000000-0000-4000-8000-000000000002",
    characterVersionId: "00000000-0000-4000-8000-000000000003",
    mode: "companion",
    title: "测试角色",
    activeLeafMessageId: null,
    memoryCursorMessageId: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastMessage: null,
  };
}

function createLink(chatId = String(CHAT_ID)): TelegramLink {
  return {
    id: randomUUID(),
    userId: "user-1",
    chatId,
    username: "alice",
    status: "active",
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
}

const runningGateways: TelegramGateway[] = [];

function createFixture(options: FixtureOptions = {}) {
  const client = new ScriptedTelegramClient();
  const linkService = new FakeLinkService();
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
    now: () => clock.value,
    pollIntervalMs: options.pollIntervalMs ?? 1000,
    rateLimitMs: options.rateLimitMs ?? 2000,
    stopWaitMs: options.stopWaitMs ?? 200,
    ...(options.outboundRetry === undefined ? {} : { outboundRetry: options.outboundRetry }),
  });
  runningGateways.push(gateway);
  return {
    gateway,
    client,
    linkService,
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
  fixture.conversations.previews = [createConversation()];
  return link;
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

  it("claims and ignores groups, bots, empty texts, unknown commands and message-less updates", async () => {
    const fixture = createFixture();
    fixture.client.script.push([
      createUpdate(1, "群里说话", { chatId: -100, chatType: "group" }),
      createUpdate(2, "bot 消息", { isBot: true }),
      createUpdate(3, undefined),
      createUpdate(4, "/unknown"),
      { update_id: 9 },
    ]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.reliability.claims).toHaveLength(5));
    expect(fixture.reliability.claims.map((claim) => claim.chatId)).toEqual([
      "-100",
      String(CHAT_ID),
      String(CHAT_ID),
      String(CHAT_ID),
      "0",
    ]);
    expect(fixture.client.sent).toEqual([]);
    expect(fixture.chat.calls).toEqual([]);
    expect(fixture.linkService.redeemCalls).toEqual([]);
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
    const fixture = createFixture();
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
        text: `消息${String(index)}`,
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
