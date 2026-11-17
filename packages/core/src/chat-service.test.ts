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
import { StubLlmProvider, createCoreFixture } from "./testing/in-memory.ts";
import type { CoreFixture, StubPromptComposer } from "./testing/in-memory.ts";
import type { LlmProvider, LlmRequest, LlmTextResult } from "@secho/contracts";
import type { Memory } from "./entities.ts";

const OWNER_ID = "owner-1";
interface Seed {
  chat: ChatService;
  characters: CharacterService;
  conversations: ConversationService;
  characterId: string;
  conversationId: string;
}

async function seed(
  fixture: CoreFixture,
  dialoguePolicyMode: "direct" | "inline" | "planned" = "direct",
): Promise<Seed> {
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
    dialoguePolicyMode,
    chatTools: fixture.chatTools,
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
  const conversation = await conversations.create(OWNER_ID, {
    characterId: character.id,
    mode: "companion",
  });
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

  it("stores cleaned public text while keeping protocol markers out of history", async () => {
    const fixture = createCoreFixture({
      llm: new StubLlmProvider({
        text: "第一句（歪头），<secho:split>第二句？<secho:sticker:开心>",
      }),
    });
    const { chat, conversationId } = await seed(fixture);

    const events = await collect(
      chat.send({ ownerId: OWNER_ID, conversationId, channel: "telegram", content: "你好" }),
    );

    const done = events.at(-1);
    const stored = fixture.repositories.messages.items.at(-1)?.content;
    expect(stored).toBe("第一句，\n第二句？");
    expect(stored).not.toContain("<secho:");
    expect(stored).not.toContain("（歪头）");
    expect(done?.type === "message.done" ? done.message.content : null).toBe(stored);
    expect(done?.type === "message.done" ? done.delivery?.map((item) => item.text) : []).toEqual([
      "第一句",
      "第二句？",
    ]);
    expect(fixture.repositories.messages.items.at(-1)?.stickerIntents).toEqual(["开心"]);
    expect((fixture.composer as StubPromptComposer).inputs[0]?.channel).toBe("telegram");
  });

  it("records an inline policy without exposing it in the reply", async () => {
    const policy = {
      speechActs: ["invite" as const],
      evidenceMessageIds: [] as string[],
      strategyId: null,
      register: "亲近",
      sayIntention: false,
      factRefs: [] as string[],
    };
    const fixture = createCoreFixture({
      llm: new StubLlmProvider({
        text: `先吃饭吧。<secho:policy>${JSON.stringify(policy)}</secho:policy>`,
      }),
    });
    const { chat, conversationId } = await seed(fixture, "inline");

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" }));

    const done = events.at(-1);
    expect(done?.type === "message.done" ? done.message.content : null).toBe("先吃饭吧。");
    const stored = fixture.repositories.messages.items.at(-1)?.content;
    expect(stored).toBe("先吃饭吧。");
    expect(stored).not.toContain("<secho:policy>");
    expect(fixture.repositories.snapshots.items[0]?.policy).toEqual(policy);
  });

  it("plans a policy in a separate call and records its usage and trace", async () => {
    const policy = {
      speechActs: ["provoke"],
      evidenceMessageIds: [] as string[],
      strategyId: null,
      register: "平声",
      sayIntention: false,
      factRefs: [] as string[],
    };
    class ScriptedProvider implements LlmProvider {
      readonly requests: LlmRequest[] = [];
      private readonly responses: LlmTextResult[];
      constructor(responses: LlmTextResult[]) {
        this.responses = responses;
      }
      async generateText(request: LlmRequest): Promise<LlmTextResult> {
        this.requests.push(request);
        const next = this.responses.shift();
        if (next === undefined) throw new Error("缺少脚本响应");
        return next;
      }
      async generateObject(): Promise<never> {
        throw new Error("不支持 generateObject");
      }
    }
    const provider = new ScriptedProvider([
      {
        text: JSON.stringify(policy),
        usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60, latencyMs: 5 },
      },
      {
        text: "哦。",
        usage: { inputTokens: 30, outputTokens: 10, totalTokens: 40, latencyMs: 6 },
      },
    ]);
    const fixture = createCoreFixture({ llm: provider });
    const { chat, conversationId } = await seed(fixture, "planned");

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" }));

    const done = events.at(-1);
    expect(done?.type === "message.done" ? done.message.content : null).toBe("哦。");
    expect(provider.requests).toHaveLength(2);
    expect((fixture.composer as StubPromptComposer).inputs[0]?.dialoguePolicy).toEqual(policy);
    expect(fixture.repositories.snapshots.items[0]?.policy).toEqual(policy);
    expect(fixture.repositories.snapshots.items[0]?.trace?.[0]?.kind).toBe("policy");
    expect(fixture.repositories.usage.items).toHaveLength(2);
    const usageEvent = done?.type === "message.done" ? done.usage : null;
    expect(usageEvent?.inputTokens).toBe(70);
  });

  it("fails the turn when the planned policy is invalid", async () => {
    class InvalidPolicyProvider implements LlmProvider {
      async generateText(): Promise<LlmTextResult> {
        return {
          text: "不是 JSON",
          usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10, latencyMs: 1 },
        };
      }
      async generateObject(): Promise<never> {
        throw new Error("不支持 generateObject");
      }
    }
    const fixture = createCoreFixture({ llm: new InvalidPolicyProvider() });
    const { chat, conversationId } = await seed(fixture, "planned");

    const events = await collect(chat.send({ ownerId: OWNER_ID, conversationId, content: "你好" }));

    expect(events.at(-1)).toMatchObject({ type: "error", code: "llm_failed" });
    expect(
      fixture.repositories.messages.items.filter((message) => message.senderType === "character"),
    ).toHaveLength(0);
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

    expect(events.map((event) => event.type)).toEqual(["error"]);
    expect(events.at(-1)).toMatchObject({ code: "llm_failed" });
    expect(fixture.repositories.messages.items).toHaveLength(1);
    expect(fixture.repositories.snapshots.items).toHaveLength(1);
    expect(fixture.repositories.usage.items[0]?.estimated).toBe(true);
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

    expect(events.map((event) => event.type)).toEqual([]);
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
    const memory: Memory = {
      id: "memory-1",
      userId: OWNER_ID,
      characterId: "",
      conversationId: null,
      realm: "companion",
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
