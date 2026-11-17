import { describe, expect, it } from "vitest";
import { ChatService } from "./chat-service.ts";
import { CharacterService } from "./character-service.ts";
import { ConversationService } from "./conversation-service.ts";
import type { MemoryRetrievalInput, MemoryRetriever } from "./ports.ts";
import type { Message, ProactiveTrigger } from "./entities.ts";
import { ProactiveMessageService } from "./proactive-message-service.ts";
import { StubLlmProvider, StubPromptComposer, createCoreFixture } from "./testing/in-memory.ts";
import type { CoreFixture } from "./testing/in-memory.ts";
import { ChatServiceError } from "./errors.ts";

const OWNER_ID = "owner-1";
const SEED_USER_MESSAGE = "最近工作好忙，可能没空回你。";

interface Seed {
  characterId: string;
  conversationId: string;
  activeLeafId: string;
}

function trigger(conversationId: string): ProactiveTrigger {
  return {
    id: "trigger-1",
    userId: OWNER_ID,
    characterId: "character-1",
    conversationId,
    kind: "memory_followup",
    reason: "记忆回访：用户提过周末要考试",
    score: 0.675,
    status: "pending",
    messageId: null,
    createdAt: new Date("2026-11-16T10:00:00.000Z"),
    decidedAt: null,
    sentAt: null,
  };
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
    dialoguePolicyMode: "direct",
    chatTools: fixture.chatTools,
  });
  const character = await characters.create(OWNER_ID, {
    name: "林晚",
    core: {
      description: "安静的图书管理员。",
      personality: "温柔，话不多。",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
  });
  const conversation = await conversations.create(OWNER_ID, {
    characterId: character.id,
    mode: "companion",
  });
  for await (const event of chat.send({
    ownerId: OWNER_ID,
    conversationId: conversation.id,
    content: SEED_USER_MESSAGE,
  })) {
    if (event.type === "message.done") break;
  }
  const updated = await fixture.repositories.conversations.findById(conversation.id);
  const activeLeafId = updated?.activeLeafMessageId ?? "";
  return { characterId: character.id, conversationId: conversation.id, activeLeafId };
}

function useProvider(fixture: CoreFixture, llm: StubLlmProvider): void {
  fixture.llmResolver.resolve = async () => ({ provider: llm, model: "test-model" });
}

function createService(
  fixture: CoreFixture,
  overrides: {
    composer?: StubPromptComposer;
    memoryRetriever?: MemoryRetriever;
  } = {},
): ProactiveMessageService {
  return new ProactiveMessageService({
    unitOfWork: fixture.repositories,
    repositories: fixture.repositories,
    composer: overrides.composer ?? new StubPromptComposer({ system: "BASE-SYSTEM" }),
    attributeDefinitions: fixture.attributeDefinitions,
    llmResolver: fixture.llmResolver,
    memoryRetriever: overrides.memoryRetriever ?? fixture.memoryRetriever,
    traitAdaptations: fixture.traitAdaptations,
    model: fixture.model,
    clock: fixture.clock,
    ids: fixture.ids,
  });
}

describe("ProactiveMessageService.generate", () => {
  it("composes a no-user-input prompt, cleans the reply and appends the character message", async () => {
    const fixture = createCoreFixture();
    const seeded = await seed(fixture);
    const llm = new StubLlmProvider({ text: "（微笑）晚上好呀<secho:split>今天过得怎么样？" });
    useProvider(fixture, llm);
    const composer = new StubPromptComposer({ system: "BASE-SYSTEM" });
    const memories: MemoryRetrievalInput[] = [];
    const retriever: MemoryRetriever = {
      retrieve: async (input) => {
        memories.push(input);
        return [];
      },
    };
    const service = createService(fixture, { composer, memoryRetriever: retriever });

    const result = await service.generate({
      ownerId: OWNER_ID,
      characterId: seeded.characterId,
      conversationId: seeded.conversationId,
      trigger: trigger(seeded.conversationId),
    });

    expect(result.text).toBe("晚上好呀\n今天过得怎么样？");
    const stored = await fixture.repositories.messages.findById(result.messageId);
    expect(stored).toMatchObject({
      id: result.messageId,
      conversationId: seeded.conversationId,
      parentId: seeded.activeLeafId,
      senderType: "character",
      senderId: seeded.characterId,
      content: "晚上好呀\n今天过得怎么样？",
      promptSnapshotId: null,
      proactiveTriggerId: "trigger-1",
    });
    const conversation = await fixture.repositories.conversations.findById(seeded.conversationId);
    expect(conversation?.activeLeafMessageId).toBe(result.messageId);
    expect(memories).toHaveLength(1);
    expect(memories[0]?.query).toContain("记忆回访：用户提过周末要考试");
    expect(memories[0]?.query).toContain(SEED_USER_MESSAGE);
    expect(memories[0]?.relationshipFit).toBe(0.004);
    expect(composer.inputs).toHaveLength(1);
    expect(composer.inputs[0]?.history.map((item: Message) => item.content)).toEqual([
      SEED_USER_MESSAGE,
      "你好",
    ]);
    expect(composer.inputs[0]?.channel).toBe("web");
    expect(composer.inputs[0]?.currentMessage.content).toBe("（此刻没有新的用户消息。）");
    expect(llm.requests).toHaveLength(1);
    const request = llm.requests[0];
    expect(request?.system?.startsWith("BASE-SYSTEM")).toBe(true);
    expect(request?.system).toContain(
      "现在是角色主动发起对话的时机（内部原因：记忆回访：用户提过周末要考试",
    );
    expect(request?.system).toContain("不得提到系统、自动、记忆或提醒");
    expect(request?.messages).toEqual([
      { role: "user", content: SEED_USER_MESSAGE },
      { role: "assistant", content: "你好" },
      { role: "user", content: "（此刻没有新的用户消息。）" },
    ]);
    expect(request?.temperature).toBe(0.95);
    expect(request?.maxOutputTokens).toBe(200);
  });

  it("rejects an empty cleaned reply without writing a message", async () => {
    const fixture = createCoreFixture();
    const seeded = await seed(fixture);
    useProvider(fixture, new StubLlmProvider({ text: "（微笑）" }));
    const service = createService(fixture);
    const before = fixture.repositories.messages.items.length;
    const pending = service.generate({
      ownerId: OWNER_ID,
      characterId: seeded.characterId,
      conversationId: seeded.conversationId,
      trigger: trigger(seeded.conversationId),
    });

    await expect(pending).rejects.toThrow("空的主动消息");
    expect(fixture.repositories.messages.items).toHaveLength(before);
    const conversation = await fixture.repositories.conversations.findById(seeded.conversationId);
    expect(conversation?.activeLeafMessageId).toBe(seeded.activeLeafId);
  });

  it("propagates provider failures to the caller", async () => {
    const fixture = createCoreFixture();
    const seeded = await seed(fixture);
    useProvider(fixture, new StubLlmProvider({ error: new Error("provider unavailable") }));
    const service = createService(fixture);
    const pending = service.generate({
      ownerId: OWNER_ID,
      characterId: seeded.characterId,
      conversationId: seeded.conversationId,
      trigger: trigger(seeded.conversationId),
    });

    await expect(pending).rejects.toThrow("provider unavailable");
  });

  it("rejects conversations and characters that do not belong to the owner", async () => {
    const fixture = createCoreFixture();
    const seeded = await seed(fixture);
    const service = createService(fixture);

    await expect(
      service.generate({
        ownerId: "other-owner",
        characterId: seeded.characterId,
        conversationId: seeded.conversationId,
        trigger: trigger(seeded.conversationId),
      }),
    ).rejects.toMatchObject({ code: "conversation_not_found" });
    const otherCharacter = service.generate({
      ownerId: OWNER_ID,
      characterId: "other-character",
      conversationId: seeded.conversationId,
      trigger: trigger(seeded.conversationId),
    });
    await expect(otherCharacter).rejects.toBeInstanceOf(ChatServiceError);
  });
});
