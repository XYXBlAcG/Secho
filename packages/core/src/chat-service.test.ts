import { describe, expect, it } from "vitest";
import {
  LlmError,
  PromptBudgetError,
  estimateTokens,
  type ChatStreamEvent,
} from "@secho/contracts";
import { ChatService } from "./chat-service.ts";
import { CharacterService } from "./character-service.ts";
import { ConversationService } from "./conversation-service.ts";
import { ChatServiceError } from "./errors.ts";
import type { ConversationTurnLock } from "./ports.ts";
import { StubLlmProvider, createCoreFixture } from "./testing/in-memory.ts";
import type { CoreFixture, StubPromptComposer } from "./testing/in-memory.ts";

const OWNER_ID = "owner-1";
const LOCK_TTL_MS = 120_000;

interface LockAcquireInput {
  conversationId: string;
  holder: string;
  now: Date;
  ttlMs: number;
}

class ControlledTurnLock implements ConversationTurnLock {
  readonly acquireCalls: LockAcquireInput[] = [];
  readonly releases: Array<{ conversationId: string; token: string }> = [];
  readonly heldByOthers = new Set<string>();
  private readonly tokens = new Map<string, string>();
  private granted = 0;

  async acquire(input: LockAcquireInput): Promise<string | null> {
    this.acquireCalls.push(input);
    if (this.heldByOthers.has(input.conversationId) || this.tokens.has(input.conversationId))
      return null;
    this.granted += 1;
    const token = `lock-token-${this.granted}`;
    this.tokens.set(input.conversationId, token);
    return token;
  }

  async release(conversationId: string, token: string): Promise<void> {
    this.releases.push({ conversationId, token });
    if (this.tokens.get(conversationId) === token) this.tokens.delete(conversationId);
  }

  isHeld(conversationId: string): boolean {
    return this.tokens.has(conversationId);
  }
}

interface Seed {
  chat: ChatService;
  characters: CharacterService;
  conversations: ConversationService;
  characterId: string;
  conversationId: string;
}

async function seed(fixture: CoreFixture): Promise<Seed> {
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const conversations = new ConversationService({
    characters: fixture.repositories.characters,
    conversations: fixture.repositories.conversations,
    messages: fixture.repositories.messages,
    snapshots: fixture.repositories.snapshots,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const chat = new ChatService({
    repositories: fixture.repositories,
    unitOfWork: fixture.repositories,
    ids: fixture.ids,
    clock: fixture.clock,
    llmResolver: fixture.llmResolver,
    composer: fixture.composer,
    model: fixture.model,
    attributeDefinitions: fixture.attributeDefinitions,
    memoryRetriever: fixture.memoryRetriever,
    traitAdaptations: fixture.traitAdaptations,
    turnLock: fixture.turnLock,
  });
  const character = await characters.create(OWNER_ID, {
    name: "小满",
    core: {
      description: "安静的女仆",
      personality: "嘴硬心软",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
  });
  const conversation = await conversations.create(OWNER_ID, { characterId: character.id });
  return {
    chat,
    characters,
    conversations,
    characterId: character.id,
    conversationId: conversation.id,
  };
}

async function collect(iterable: AsyncIterable<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

describe("ChatService.send", () => {
  it("persists the exchange and streams the reply", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" }));

    expect(events.map((event) => event.type)).toEqual([
      "message.start",
      "message.delta",
      "message.delta",
      "message.done",
    ]);
    const done = events.at(-1);
    expect(done?.type === "message.done" ? done.message.content : null).toBe("你好");
    const messages = fixture.repositories.messages.items;
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ senderType: "user", content: "你好" });
    expect(messages[1]).toMatchObject({ senderType: "character", content: "你好" });
    expect(fixture.repositories.conversations.items[0]?.activeLeafMessageId).toBe(messages[1]?.id);
    expect(fixture.repositories.snapshots.items).toHaveLength(1);
    expect(fixture.repositories.usage.items).toHaveLength(1);
  });

  it("passes prior history to the composer but not the new message", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "第一句" }));
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "第二句" }));

    const composer = fixture.composer as StubPromptComposer;
    expect(composer.inputs).toHaveLength(2);
    expect(composer.inputs[1]?.history.map((message) => message.content)).toEqual([
      "第一句",
      "你好",
    ]);
    expect(composer.inputs[1]?.currentMessage.content).toBe("第二句");
  });

  it("passes the web channel to the composer by default", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);

    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" }));

    const composer = fixture.composer as StubPromptComposer;
    expect(composer.inputs[0]?.channel).toBe("web");
  });

  it("passes an explicit telegram channel to the composer", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);

    await collect(
      chat.send({ ownerId: OWNER_ID, conversationId, channel: "telegram", content: "你好" }),
    );

    const composer = fixture.composer as StubPromptComposer;
    expect(composer.inputs[0]?.channel).toBe("telegram");
  });

  it("falls back to generateText when the provider cannot stream", async () => {
    const fixture = createCoreFixture({
      llm: new StubLlmProvider({ text: "整段回复" }),
    });
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "hi" }));

    expect(events.map((event) => event.type)).toEqual([
      "message.start",
      "message.delta",
      "message.done",
    ]);
    expect(fixture.repositories.messages.items.at(-1)?.content).toBe("整段回复");
  });

  it("yields an error and persists nothing when the model fails", async () => {
    const fixture = createCoreFixture({
      llm: new StubLlmProvider({ deltas: ["半句"], error: new LlmError("boom", "network") }),
    });
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "hi" }));

    expect(events.map((event) => event.type)).toEqual(["message.start", "error"]);
    expect(events.at(-1)).toMatchObject({ code: "llm_failed" });
    expect(fixture.repositories.messages.items).toHaveLength(1);
    expect(fixture.repositories.snapshots.items).toHaveLength(1);
    expect(fixture.repositories.usage.items).toHaveLength(0);
  });

  it("stops without persisting when the request is aborted", async () => {
    const controller = new AbortController();
    const llm = new StubLlmProvider();
    llm.streamText = async () => ({
      textStream: (async function* () {
        yield "开头";
        controller.abort();
        yield "结尾";
      })(),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2, latencyMs: 10 }),
    });
    const fixture = createCoreFixture({ llm });
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(
      chat.send({ ownerId: OWNER_ID, conversationId, content: "hi", signal: controller.signal }),
    );

    expect(events.map((event) => event.type)).toEqual(["message.start", "message.delta"]);
    expect(fixture.repositories.messages.items).toHaveLength(1);
  });

  it("counts the current user input against the prompt budget", async () => {
    const fixture = createCoreFixture({
      model: { contextWindow: 2048, reservedOutput: 256, maxOutputTokens: 128 },
    });
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(
      chat.send({ ownerId: OWNER_ID, conversationId, content: "字".repeat(8000) }),
    );

    expect(events).toEqual([
      { type: "error", code: "context_budget_exceeded", message: "上下文预算不足，无法生成回复" },
    ]);
    expect(fixture.repositories.snapshots.items).toHaveLength(0);
    expect(fixture.repositories.usage.items).toHaveLength(0);
  });

  it("reserves the current user input in the window handed to the composer", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);
    const content = "今天有点累。";

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content }));

    expect(events.at(-1)?.type).toBe("message.done");
    const inputTokens = estimateTokens(content);
    const composer = fixture.composer as StubPromptComposer;
    expect(composer.inputs[0]?.contextWindow).toBe(fixture.model.contextWindow - inputTokens);
    const snapshot = fixture.repositories.snapshots.items[0];
    expect(snapshot?.tokenCounts).toEqual({
      prompt: (snapshot?.plan.totalTokens ?? 0) + inputTokens,
      contextWindow: fixture.model.contextWindow,
      reservedOutput: fixture.model.reservedOutput,
    });
  });

  it("reports a context budget failure before calling the model", async () => {
    const fixture = createCoreFixture({
      composer: {
        compose: () => {
          throw new PromptBudgetError("预算不足");
        },
      },
    });
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "hi" }));

    expect(events).toEqual([
      { type: "error", code: "context_budget_exceeded", message: "上下文预算不足，无法生成回复" },
    ]);
    expect(fixture.repositories.snapshots.items).toHaveLength(0);
  });

  it("rejects conversations owned by another user", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);

    await expect(
      collect(chat.send({ ownerId: "other-owner", conversationId, content: "hi" })),
    ).rejects.toBeInstanceOf(ChatServiceError);
    await expect(
      collect(chat.send({ ownerId: "other-owner", conversationId, content: "hi" })),
    ).rejects.toMatchObject({ code: "conversation_not_found" });
  });
});

describe("ChatService.regenerate", () => {
  it("creates a sibling reply and moves the active leaf", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "第一句" }));
    const original = fixture.repositories.messages.items.at(-1);
    if (!original) throw new Error("seed 失败");

    const events = await collect(
      chat.regenerate({ ownerId: OWNER_ID, conversationId, messageId: original.id }),
    );

    expect(events.map((event) => event.type)).toEqual([
      "message.start",
      "message.delta",
      "message.delta",
      "message.done",
    ]);
    const messages = fixture.repositories.messages.items;
    expect(messages).toHaveLength(3);
    expect(messages[2]?.parentId).toBe(messages[0]?.id);
    expect(messages[2]?.id).not.toBe(original.id);
    expect(fixture.repositories.conversations.items[0]?.activeLeafMessageId).toBe(messages[2]?.id);
    expect(messages[1]?.promptSnapshotId).not.toBe(messages[2]?.promptSnapshotId);
  });

  it("passes the channel to the composer when regenerating", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "第一句" }));
    const reply = fixture.repositories.messages.items.at(-1);
    if (!reply) throw new Error("seed 失败");

    await collect(
      chat.regenerate({
        ownerId: OWNER_ID,
        conversationId,
        messageId: reply.id,
        channel: "telegram",
      }),
    );

    const composer = fixture.composer as StubPromptComposer;
    expect(composer.inputs.at(-1)?.channel).toBe("telegram");
  });

  it("rejects regenerating a message that is not the active leaf", async () => {
    const fixture = createCoreFixture();
    const { chat, conversationId } = await seed(fixture);
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "第一句" }));
    const firstReply = fixture.repositories.messages.items.at(-1);
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "第二句" }));
    if (!firstReply) throw new Error("seed 失败");

    await expect(
      collect(chat.regenerate({ ownerId: OWNER_ID, conversationId, messageId: firstReply.id })),
    ).rejects.toMatchObject({ code: "regenerate_target_invalid" });
  });
});

describe("ChatService memory retrieval", () => {
  it("passes retrieved memories to the composer and records their ids in the snapshot", async () => {
    const fixture = createCoreFixture();
    const memory = {
      id: "memory-1",
      userId: OWNER_ID,
      characterId: "",
      conversationId: null,
      scope: "character_user" as const,
      kind: "preference" as const,
      content: "对方喜欢热牛奶。",
      importance: 7,
      confidence: 0.8,
      sensitivity: "normal" as const,
      status: "active" as const,
      sourceMessageIds: [],
      extractorVersion: "test",
      dedupeKey: "dedupe-1",
      embedding: null,
      createdAt: fixture.clock.now(),
      updatedAt: fixture.clock.now(),
      lastAccessedAt: null,
    };
    let retrievedConversationId = "";
    fixture.memoryRetriever = {
      retrieve: async (input) => {
        memory.characterId = input.characterId;
        retrievedConversationId = input.conversationId;
        return [memory];
      },
    };
    const { chat, conversationId } = await seed(fixture);
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "我想喝点热牛奶" }));

    const composer = fixture.composer as StubPromptComposer;
    expect(retrievedConversationId).toBe(conversationId);
    expect(composer.inputs[0]?.memories.map((item) => item.id)).toEqual(["memory-1"]);
    expect(fixture.repositories.snapshots.items[0]?.memoryIds).toEqual(["memory-1"]);
    expect(fixture.repositories.outbox.items[0]?.type).toBe("memory.extract.requested");
  });
});

describe("ChatService turn locking", () => {
  it("acquires with the channel identity and releases after a completed turn", async () => {
    const fixture = createCoreFixture();
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);

    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" }));

    expect(lock.acquireCalls).toEqual([
      { conversationId, holder: "web", now: fixture.clock.now(), ttlMs: LOCK_TTL_MS },
    ]);
    expect(lock.releases).toEqual([{ conversationId, token: "lock-token-1" }]);
    expect(lock.isHeld(conversationId)).toBe(false);
  });

  it("passes the telegram channel as the lock holder", async () => {
    const fixture = createCoreFixture();
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);

    await collect(
      chat.send({ ownerId: OWNER_ID, conversationId, channel: "telegram", content: "你好" }),
    );

    expect(lock.acquireCalls[0]?.holder).toBe("telegram");
    expect(lock.releases).toHaveLength(1);
  });

  it("rejects a turn while another holder owns the conversation", async () => {
    const fixture = createCoreFixture();
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);
    lock.heldByOthers.add(conversationId);

    await expect(
      collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" })),
    ).rejects.toMatchObject({ code: "conversation_busy", message: "对方正在回复，请稍候" });
    expect(fixture.repositories.messages.items).toHaveLength(0);
    expect(lock.releases).toHaveLength(0);
  });

  it("shares one mutex across channels so the second turn reports busy", async () => {
    const fixture = createCoreFixture();
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);

    const iterable = chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" });
    const iterator = iterable[Symbol.asyncIterator]();
    const started = await iterator.next();
    expect(started.done).toBe(false);
    expect(started.value).toMatchObject({ type: "message.start" });

    await expect(
      collect(
        chat.send({ ownerId: OWNER_ID, conversationId, channel: "telegram", content: "在吗" }),
      ),
    ).rejects.toMatchObject({ code: "conversation_busy" });

    await iterator.return?.(undefined);

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "再来" }));
    expect(events.at(-1)?.type).toBe("message.done");
    expect(lock.releases.map((release) => release.token)).toEqual(["lock-token-1", "lock-token-2"]);
    expect(lock.isHeld(conversationId)).toBe(false);
  });

  it("releases the lock when the consumer stops early", async () => {
    const fixture = createCoreFixture();
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);

    const iterable = chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" });
    const iterator = iterable[Symbol.asyncIterator]();
    await iterator.next();
    expect(lock.isHeld(conversationId)).toBe(true);

    await iterator.return?.(undefined);

    expect(lock.releases).toEqual([{ conversationId, token: "lock-token-1" }]);
    expect(lock.isHeld(conversationId)).toBe(false);
  });

  it("releases the lock when generation throws", async () => {
    const fixture = createCoreFixture({ llm: new StubLlmProvider({ error: new Error("boom") }) });
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);

    await expect(
      collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" })),
    ).rejects.toThrow("boom");

    expect(lock.releases).toEqual([{ conversationId, token: "lock-token-1" }]);
    expect(lock.isHeld(conversationId)).toBe(false);
  });

  it("releases the lock when the request is aborted mid stream", async () => {
    const controller = new AbortController();
    const llm = new StubLlmProvider();
    llm.streamText = async () => ({
      textStream: (async function* () {
        yield "开头";
        controller.abort();
        yield "结尾";
      })(),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2, latencyMs: 10 }),
    });
    const fixture = createCoreFixture({ llm });
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(
      chat.send({ ownerId: OWNER_ID, conversationId, content: "你好", signal: controller.signal }),
    );

    expect(events.map((event) => event.type)).toEqual(["message.start", "message.delta"]);
    expect(lock.releases).toEqual([{ conversationId, token: "lock-token-1" }]);
    expect(lock.isHeld(conversationId)).toBe(false);
  });

  it("holds separate locks for different conversations", async () => {
    const fixture = createCoreFixture();
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversations, characterId, conversationId } = await seed(fixture);
    const other = await conversations.create(OWNER_ID, { characterId });

    const iterable = chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" });
    const first = iterable[Symbol.asyncIterator]();
    await first.next();
    const otherEvents = await collect(
      chat.send({ ownerId: OWNER_ID, conversationId: other.id, content: "你好" }),
    );
    await first.return?.(undefined);

    expect(otherEvents.at(-1)?.type).toBe("message.done");
    expect(lock.acquireCalls.map((call) => call.conversationId)).toEqual([
      conversationId,
      other.id,
    ]);
    expect(lock.releases.map((release) => release.conversationId)).toEqual([
      other.id,
      conversationId,
    ]);
  });

  it("locks regenerate turns and reports busy while held", async () => {
    const fixture = createCoreFixture();
    const lock = new ControlledTurnLock();
    fixture.turnLock = lock;
    const { chat, conversationId } = await seed(fixture);
    await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "第一句" }));
    const reply = fixture.repositories.messages.items.at(-1);
    if (!reply) throw new Error("seed 失败");

    lock.heldByOthers.add(conversationId);
    await expect(
      collect(chat.regenerate({ ownerId: OWNER_ID, conversationId, messageId: reply.id })),
    ).rejects.toMatchObject({ code: "conversation_busy" });
    expect(lock.releases).toHaveLength(1);

    lock.heldByOthers.delete(conversationId);
    const events = await collect(
      chat.regenerate({ ownerId: OWNER_ID, conversationId, messageId: reply.id }),
    );
    expect(events.at(-1)?.type).toBe("message.done");
    expect(lock.acquireCalls).toHaveLength(3);
    expect(lock.releases.map((release) => release.token)).toEqual(["lock-token-1", "lock-token-2"]);
    expect(lock.isHeld(conversationId)).toBe(false);
  });
});
