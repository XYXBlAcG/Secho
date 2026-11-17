import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AttachmentService,
  CharacterService,
  ChatService,
  ConversationService,
  TelegramLinkService,
} from "@secho/core";
import {
  createCoreFixture,
  StubLlmProvider,
} from "../../../packages/core/src/testing/in-memory.ts";
import { ChatPromptComposer } from "@secho/llm";
import { TelegramApiError } from "@secho/telegram";
import type {
  GetUpdatesInput,
  SendChatActionInput,
  SendMessageInput,
  SendStickerInput,
  TelegramMessage,
  TelegramStickerSet,
  TelegramUpdate,
  TelegramUser,
} from "@secho/telegram";
import { TelegramGateway } from "./telegram-gateway.ts";

class ScriptedTelegramClient {
  async downloadFile(): Promise<Uint8Array> {
    return new Uint8Array([1]);
  }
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

const running: TelegramGateway[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await Promise.all(running.splice(0).map((g) => g.stop()));
  vi.useRealTimers();
});

function update(id: number, text: string, chatId = 100): TelegramUpdate {
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 0,
      chat: { id: chatId, type: "private" },
      from: { id: 7, is_bot: false, first_name: "User" },
      text,
    },
  };
}

async function fixture(text = "第一句，<secho:split>第二句？") {
  const provider = new StubLlmProvider({ text });
  delete provider.streamText;
  const f = createCoreFixture({
    llm: provider,
    model: { contextWindow: 32768 },
    composer: new ChatPromptComposer(),
  });
  f.clock = { now: () => new Date(Date.now()), advance: (ms) => vi.advanceTimersByTime(ms) };
  f.ids = { next: randomUUID };
  const r = f.repositories;
  const ownerId = randomUUID();
  const characters = new CharacterService({
    ...f,
    characters: r.characters,
    addresses: r.addresses,
    lore: r.lore,
  });
  const conversations = new ConversationService({
    ...f,
    characters: r.characters,
    conversations: r.conversations,
    messages: r.messages,
    snapshots: r.snapshots,
  });
  const character = await characters.create(ownerId, {
    name: "测试角色",
    core: {
      description: "角色",
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
    profile: {
      greetingVariants: [],
      quirks: [],
      exampleDialogues: [],
      stickerPacks: ["test_pack"],
    },
  });
  const conversation = await conversations.create(ownerId, {
    characterId: character.id,
    mode: "companion",
  });
  r.telegram.links.push({
    id: randomUUID(),
    userId: ownerId,
    chatId: "100",
    username: null,
    status: "active",
    activeConversationId: conversation.id,
    linkedAt: f.clock.now(),
    revokedAt: null,
  });
  const chat = new ChatService({ ...f, unitOfWork: r });
  const links = new TelegramLinkService({ ...f, telegram: r.telegram });
  const client = new ScriptedTelegramClient();
  const gateway = new TelegramGateway({
    attachments: new AttachmentService({
      ...f,
      repositories: r,
      unitOfWork: r,
      processor: {
        process: async (data) => ({ data, mediaType: "image/png", width: 1, height: 1 }),
      },
    }),
    getToken: async () => "123456:example",
    linkService: links,
    characterService: characters,
    conversationService: conversations,
    chat,
    conversations: r.conversations,
    reliability: r.telegramGateway,
    ids: f.ids,
    logger: { info() {}, warn() {}, debug() {} },
    clientFactory: () => client,
    pollIntervalMs: 1,
    stickerPack: null,
    now: () => Date.now(),
  });
  running.push(gateway);
  const intake = async (...batches: TelegramUpdate[][]) => {
    client.script.push(...batches);
    gateway.start();
    await vi.advanceTimersByTimeAsync(20);
  };
  const generate = async () => {
    await vi.advanceTimersByTimeAsync(1500);
    await chat.processPending();
    await vi.advanceTimersByTimeAsync(10000);
  };
  return {
    f,
    r,
    ownerId,
    characters,
    character,
    conversations,
    conversation,
    chat,
    provider,
    client,
    gateway,
    intake,
    generate,
  };
}

describe("Telegram gateway with core turns", () => {
  it("collects album photos with captions and passes their bytes with later text", async () => {
    const t = await fixture();
    const first = update(1, "");
    const second = update(2, "");
    delete first.message!.text;
    delete second.message!.text;
    first.message!.photo = [{ file_id: "one", file_unique_id: "one", width: 10, height: 10 }];
    first.message!.media_group_id = "album";
    first.message!.caption = "看这两张";
    second.message!.photo = [{ file_id: "two", file_unique_id: "two", width: 10, height: 10 }];
    second.message!.media_group_id = "album";
    await t.intake([first, second], [update(3, "差别在哪里？")]);
    expect(t.r.messages.items.map((message) => message.attachments?.length ?? 0)).toEqual([
      1, 1, 0,
    ]);
    await t.generate();
    expect(JSON.stringify(t.provider.requests[0]?.messages)).toContain(
      "data:image/png;base64,AQ==",
    );
    expect(t.r.attachments.items).toHaveLength(2);
    expect(t.r.messages.items[0]?.content).toBe("看这两张");
  });

  it("rejects a fifth album image without retrying the whole update batch", async () => {
    const t = await fixture();
    const photos = Array.from({ length: 5 }, (_, index) => {
      const item = update(index + 1, "");
      delete item.message!.text;
      item.message!.photo = [
        { file_id: String(index), file_unique_id: String(index), width: 1, height: 1 },
      ];
      item.message!.media_group_id = "album";
      return item;
    });
    await t.intake(photos);
    expect(t.r.messages.items).toHaveLength(4);
    expect(t.client.sent.some((message) => message.text.includes("最多发送4张"))).toBe(true);
  });

  it("receives successive polling batches before generating and sends one reply without trailing commas", async () => {
    const t = await fixture();
    await t.intake([update(1, "今天没考好")], [update(2, "先别给建议")]);
    expect(t.r.messages.items.map((m) => m.content)).toEqual(["今天没考好", "先别给建议"]);
    expect(t.provider.requests).toHaveLength(0);
    await t.generate();
    expect(t.provider.requests).toHaveLength(1);
    expect(t.client.sent.map((m) => m.text)).toEqual(["第一句", "第二句？"]);
    expect(t.r.telegramGateway.outbound.every((m) => m.conversationId === t.conversation.id)).toBe(
      true,
    );
    expect(t.client.actions.length).toBe(2);
  });

  it("deduplicates repeated updates through the durable receipt before processing", async () => {
    const t = await fixture();
    await t.intake([update(1, "你好"), update(1, "你好")]);
    expect(t.r.messages.items).toHaveLength(1);
    expect(t.r.telegramGateway.receipts.size).toBe(1);
    expect(t.r.messages.items[0]?.inputKey).toContain("telegram:123456:1");
  });

  it("keeps commands outside the conversation and handles active conversation changes", async () => {
    const t = await fixture();
    const second = await t.conversations.create(t.ownerId, {
      characterId: t.character.id,
      mode: "companion",
    });
    await t.intake([
      update(1, "/chat 2"),
      update(2, "你好"),
      update(3, "/who"),
      update(4, "/help"),
    ]);
    expect(t.r.messages.items[0]?.conversationId).toBe(second.id);
    expect(t.client.sent.some((m) => m.text.includes("测试角色"))).toBe(true);
    expect(t.client.sent.some((m) => m.text.includes("/characters"))).toBe(true);
  });

  it("does not ingest groups or bots and guides unbound chats", async () => {
    const t = await fixture();
    const group = update(1, "hello");
    group.message!.chat.type = "group";
    const bot = update(2, "hello");
    bot.message!.from!.is_bot = true;
    await t.intake([group, bot, update(3, "hello", 101)]);
    expect(t.r.messages.items).toHaveLength(0);
    expect(t.client.sent[0]?.text).toContain("绑定码");
  });

  it("recovers pending deliveries while long polling is idle and retries without overtaking", async () => {
    const t = await fixture();
    t.client.sendFailures.push(new TelegramApiError(429, "rate limit", 2));
    await t.intake([update(1, "hello")]);
    await t.generate();
    expect(t.client.sent.map((m) => m.text)).toEqual(["第一句", "第一句", "第二句？"]);
    expect(t.r.telegramGateway.outbound.every((m) => m.status === "sent")).toBe(true);
  });

  it("stops retrying a terminal delivery failure and unblocks the next message", async () => {
    const t = await fixture();
    t.client.sendFailures.push(new TelegramApiError(403, "bot was blocked by the user"));
    await t.intake([update(1, "hello")]);
    await t.generate();
    expect(
      t.r.telegramGateway.outbound.filter((m) => m.kind === "text").map((m) => m.status),
    ).toEqual(["failed", "sent"]);
    expect(t.client.sent.map((m) => m.text)).toEqual(["第一句", "第二句？"]);
    expect(t.r.telegramGateway.outbound.every((m) => m.status !== "pending")).toBe(true);
  });

  it("resolves scoped sticker intents from the character pack after the text", async () => {
    const t = await fixture("你好<secho:sticker:开心>");
    t.client.stickerSets.set("test_pack", {
      name: "test_pack",
      stickers: [{ file_id: "happy", emoji: "😄", format: "static" }],
    });
    await t.intake([update(1, "hello")]);
    await t.generate();
    expect(t.client.sent.map((m) => m.text)).toEqual(["你好"]);
    expect(t.client.stickers[0]?.fileId).toBe("happy");
  });

  it("cleans deleted characters and queued deliveries before delivery", async () => {
    const t = await fixture();
    await t.intake([update(1, "hello")]);
    await vi.advanceTimersByTimeAsync(1500);
    await t.chat.processPending();
    await t.characters.delete(t.ownerId, t.character.id);
    await vi.advanceTimersByTimeAsync(10000);
    expect(t.client.sent).toHaveLength(0);
    expect(t.r.telegram.links[0]?.activeConversationId).toBeNull();
  });

  it("retains accepted input after gateway restart and does not generate when told to wait", async () => {
    const t = await fixture("<secho:wait>");
    await t.intake([update(1, "先不用回")]);
    await t.gateway.stop();
    await vi.advanceTimersByTimeAsync(1500);
    await t.chat.processPending();
    t.gateway.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.r.messages.items).toHaveLength(1);
    expect(t.client.sent).toHaveLength(0);
    expect((await t.chat.status(t.ownerId, t.conversation.id)).status).toBe("idle");
  });
  it("cancels an unpublished Telegram turn when explicitly changing conversations", async () => {
    const t = await fixture();
    const second = await t.conversations.create(t.ownerId, {
      characterId: t.character.id,
      mode: "companion",
    });
    await t.intake([update(1, "旧会话的输入"), update(2, "/chat 2"), update(3, "新会话的输入")]);
    await t.generate();
    expect(t.provider.requests).toHaveLength(1);
    expect(
      t.r.messages.items.filter((message) => message.senderType === "character")[0]?.conversationId,
    ).toBe(second.id);
    expect((await t.chat.status(t.ownerId, t.conversation.id)).status).toBe("idle");
  });
});
