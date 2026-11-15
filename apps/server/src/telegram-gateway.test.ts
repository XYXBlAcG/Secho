import { randomUUID } from "node:crypto";
import type { ChatStreamEvent } from "@secho/contracts";
import { ChatServiceError } from "@secho/core";
import type {
  ChatService,
  ConversationRepository,
  ConversationWithLastMessage,
  TelegramLink,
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
import { TelegramGateway, type TelegramGatewayLogger } from "./telegram-gateway.ts";

const TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";
const CHAT_ID = 100200300;
const BIND_GUIDE_TEXT = "请在 Web 设置页生成绑定码后发送 /start 绑定码。";
const BIND_SUCCESS_TEXT = "绑定成功，你们最近的对话已接上。直接发消息即可。";
const BIND_INVALID_TEXT = "绑定码无效或已过期，请在 Web 设置页重新生成。";
const HELP_TEXT = "发送文字即可和角色聊天；/unbind 解除绑定。";
const UNBIND_SUCCESS_TEXT = "已解除绑定。";
const NO_CONVERSATION_TEXT = "先在 Web 创建角色并开始对话。";
const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";

class ScriptedTelegramClient {
  readonly script: Array<TelegramUpdate[] | TelegramApiError> = [];
  readonly getUpdatesCalls: GetUpdatesInput[] = [];
  readonly sent: SendMessageInput[] = [];
  sendFailure: TelegramApiError | null = null;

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
    if (this.sendFailure !== null) throw this.sendFailure;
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
  events: ChatStreamEvent[] = [];

  async *send(input: ChatSendInput): AsyncIterable<ChatStreamEvent> {
    this.calls.push(input);
    for (const event of this.events) yield event;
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
  nowValues?: number[];
}

const runningGateways: TelegramGateway[] = [];

function createFixture(options: FixtureOptions = {}) {
  const client = new ScriptedTelegramClient();
  const linkService = new FakeLinkService();
  const chat = new FakeChat();
  const conversations = new FakeConversations();
  const logger = new FakeLogger();
  const settings = new FakeTelegramSettings(options.token === undefined ? TOKEN : options.token);
  const sleeps: number[] = [];
  const tokens: string[] = [];
  const nowValues = [...(options.nowValues ?? [])];
  let currentNow = 1_000_000;
  const gateway = new TelegramGateway({
    getToken: () => settings.getToken(),
    linkService,
    chat,
    conversations,
    logger,
    clientFactory: (token) => {
      tokens.push(token);
      return client;
    },
    sleep: (milliseconds) => {
      sleeps.push(milliseconds);
      return new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    },
    now: () => {
      const next = nowValues.shift();
      if (next !== undefined) currentNow = next;
      return currentNow;
    },
  });
  runningGateways.push(gateway);
  return {
    gateway,
    client,
    linkService,
    chat,
    conversations,
    logger,
    settings,
    sleeps,
    tokens,
  };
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

  it("binds a chat with /start and never logs the token", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(1, "/start abc123")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.linkService.redeemCalls).toEqual([
      { code: "abc123", chatId: String(CHAT_ID), username: "alice" },
    ]);
    expect(fixture.client.sent[0]?.text).toBe(BIND_SUCCESS_TEXT);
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

  it("answers /help and advances the offset past the handled batch", async () => {
    const fixture = createFixture();
    fixture.client.script.push([createUpdate(10, "/help"), createUpdate(12, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.client.sent.map((message) => message.text)).toEqual([HELP_TEXT, HELP_TEXT]);
    await vi.waitFor(() => expect(fixture.client.getUpdatesCalls.length).toBeGreaterThan(1));
    expect(fixture.client.getUpdatesCalls[1]?.offset).toBe(13);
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
    fixture.linkService.links.set(String(CHAT_ID), createLink());
    fixture.conversations.previews = [createConversation()];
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
    expect(fixture.client.sent[0]).toEqual({ chatId: CHAT_ID, text: "你好，世界" });
  });

  it("sends the stream error message when generation fails", async () => {
    const fixture = createFixture();
    fixture.linkService.links.set(String(CHAT_ID), createLink());
    fixture.conversations.previews = [createConversation()];
    fixture.chat.events = [delta("半截"), streamError("生成回复失败，请重试")];
    fixture.client.script.push([createUpdate(5, "你好")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.client.sent[0]?.text).toBe("生成回复失败，请重试");
  });

  it("splits replies longer than the Telegram message limit", async () => {
    const fixture = createFixture();
    fixture.linkService.links.set(String(CHAT_ID), createLink());
    fixture.conversations.previews = [createConversation()];
    const reply = `${"a".repeat(4096)}${"b".repeat(10)}`;
    fixture.chat.events = [delta("a".repeat(4096)), delta("b".repeat(10)), done(reply)];
    fixture.client.script.push([createUpdate(5, "长回复")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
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

  it("drops messages inside the per chat rate limit window", async () => {
    const fixture = createFixture();
    fixture.linkService.links.set(String(CHAT_ID), createLink());
    fixture.conversations.previews = [createConversation()];
    fixture.chat.events = [delta("收到"), done("收到")];
    fixture.client.script.push([createUpdate(1, "第一句"), createUpdate(2, "第二句")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.chat.calls).toHaveLength(1);
    expect(fixture.logger.entries).toContainEqual(
      expect.objectContaining({ level: "debug", context: { chatId: String(CHAT_ID) } }),
    );
  });

  it("handles the next message once the rate limit window passed", async () => {
    const fixture = createFixture({ nowValues: [1000, 5000] });
    fixture.linkService.links.set(String(CHAT_ID), createLink());
    fixture.conversations.previews = [createConversation()];
    fixture.chat.events = [delta("收到"), done("收到")];
    fixture.client.script.push([createUpdate(1, "第一句"), createUpdate(2, "第二句")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.chat.calls).toHaveLength(2);
  });

  it("revokes the link on /unbind", async () => {
    const fixture = createFixture();
    const link = createLink();
    fixture.linkService.links.set(String(CHAT_ID), link);
    fixture.client.script.push([createUpdate(1, "/unbind")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(1));
    expect(fixture.linkService.revoked).toEqual([{ userId: "user-1", linkId: link.id }]);
    expect(fixture.client.sent[0]?.text).toBe(UNBIND_SUCCESS_TEXT);
  });

  it("ignores groups, bots, empty texts and unknown commands", async () => {
    const fixture = createFixture();
    fixture.client.script.push([
      createUpdate(1, "群里说话", { chatId: -100, chatType: "group" }),
      createUpdate(2, "bot 消息", { isBot: true }),
      createUpdate(3, undefined),
      createUpdate(4, "/unknown"),
    ]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.getUpdatesCalls.length).toBeGreaterThan(1));
    expect(fixture.client.sent).toEqual([]);
    expect(fixture.chat.calls).toEqual([]);
    expect(fixture.linkService.redeemCalls).toEqual([]);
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

  it("logs send failures without the token and keeps polling", async () => {
    const fixture = createFixture();
    fixture.client.sendFailure = new TelegramApiError(400, "Bad Request: chat not found");
    fixture.client.script.push([createUpdate(1, "/help")], [createUpdate(2, "/help")]);
    fixture.gateway.start();
    await vi.waitFor(() => expect(fixture.client.sent).toHaveLength(2));
    expect(fixture.logger.entries.filter((entry) => entry.level === "warn").length).toBeGreaterThan(
      0,
    );
    expect(JSON.stringify(fixture.logger.entries)).not.toContain(TOKEN);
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
});
