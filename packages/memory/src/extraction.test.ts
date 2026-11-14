import { describe, expect, it } from "vitest";
import { curatedAttributes } from "@secho/attributes";
import type { EmbeddingProvider, Memory, Message } from "@secho/core";
import { buildDedupeKey } from "./dedupe.ts";
import { MEMORY_EXTRACTION_PROMPT_VERSION, MemoryExtractionService } from "./extraction.ts";
import type { MemoryExtractionResult } from "./extraction.ts";
import {
  InMemoryConversationRepository,
  InMemoryMemoryRepository,
  InMemoryMessageRepository,
  StubLlmProvider,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const USER_ID = "user-1";
const CHARACTER_ID = "character-1";
const CONVERSATION_ID = "conversation-1";
const NOW = new Date("2026-02-15T00:00:00.000Z");

interface Fixture {
  memory: InMemoryMemoryRepository;
  conversations: InMemoryConversationRepository;
  messages: InMemoryMessageRepository;
}

function createFixture(): Fixture {
  return {
    memory: new InMemoryMemoryRepository(),
    conversations: new InMemoryConversationRepository(),
    messages: new InMemoryMessageRepository(),
  };
}

function createService(
  fixture: Fixture,
  llm: StubLlmProvider,
  embeddingProvider: EmbeddingProvider | null = null,
): MemoryExtractionService {
  return new MemoryExtractionService({
    repositories: {
      memory: fixture.memory,
      conversations: fixture.conversations,
      messages: fixture.messages,
    },
    llmResolver: { resolve: async () => ({ provider: llm, model: "extraction-model" }) },
    embeddingProvider,
    ids: createSequentialIds("memory"),
    clock: createFixedClock(NOW),
  });
}

async function seedConversation(
  fixture: Fixture,
  messageCount: number,
  ownerId = USER_ID,
): Promise<string[]> {
  await fixture.conversations.create({
    id: CONVERSATION_ID,
    ownerId,
    characterId: CHARACTER_ID,
    characterVersionId: "version-1",
    mode: "companion",
    title: null,
    createdAt: NOW,
  });
  const messageIds: string[] = [];
  let parentId: string | null = null;
  for (let index = 1; index <= messageCount; index += 1) {
    const id = `message-${index}`;
    const message: Message = {
      id,
      conversationId: CONVERSATION_ID,
      parentId,
      senderType: index % 2 === 1 ? "user" : "character",
      senderId: index % 2 === 1 ? USER_ID : CHARACTER_ID,
      content: `第${index}条消息`,
      promptSnapshotId: null,
      createdAt: new Date(NOW.getTime() + index * 60_000),
    };
    await fixture.messages.insert(message);
    messageIds.push(id);
    parentId = id;
  }
  const lastMessageId = messageIds.at(-1);
  if (lastMessageId) await fixture.conversations.setActiveLeaf(CONVERSATION_ID, lastMessageId);
  return messageIds;
}

async function seedMemory(fixture: Fixture, content: string): Promise<Memory> {
  return fixture.memory.insert({
    id: "existing-memory",
    userId: USER_ID,
    characterId: CHARACTER_ID,
    conversationId: null,
    scope: "character_user",
    kind: "fact",
    content,
    importance: 6,
    confidence: 0.9,
    sensitivity: "normal",
    sourceMessageIds: [],
    extractorVersion: "m2-v1",
    dedupeKey: buildDedupeKey(content),
    embedding: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function extractionResponse(memories: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ memories, ...extra });
}

async function extract(service: MemoryExtractionService): Promise<MemoryExtractionResult> {
  return service.extract({
    conversationId: CONVERSATION_ID,
    userId: USER_ID,
    characterId: CHARACTER_ID,
  });
}

describe("MemoryExtractionService.extract", () => {
  it("skips without calling the model when fewer than six messages are new", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 5);
    const llm = new StubLlmProvider(extractionResponse([]));

    const result = await extract(createService(fixture, llm));

    expect(result).toEqual({
      status: "skipped",
      messageCount: 5,
      inserted: 0,
      duplicates: 0,
      relationshipSignals: {},
      traitSignals: [],
    });
    expect(llm.requests).toHaveLength(0);
    expect(fixture.memory.items).toHaveLength(0);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
  });

  it("extracts memories, inserts them with provenance and advances the cursor", async () => {
    const fixture = createFixture();
    const messageIds = await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(
      extractionResponse([
        {
          kind: "preference",
          content: "用户喜欢在晚上喝咖啡",
          importance: 7,
          confidence: 0.9,
          sensitivity: "normal",
        },
        {
          kind: "fact",
          content: "用户住在北京",
          importance: 5,
          confidence: 0.8,
          sensitivity: "normal",
        },
      ]),
    );

    const result = await extract(createService(fixture, llm));

    expect(result).toEqual({
      status: "extracted",
      messageCount: 6,
      inserted: 2,
      duplicates: 0,
      relationshipSignals: {},
      traitSignals: [],
    });
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-6");
    expect(fixture.memory.items).toHaveLength(2);
    expect(fixture.memory.items[0]).toMatchObject({
      conversationId: CONVERSATION_ID,
      userId: USER_ID,
      characterId: CHARACTER_ID,
      scope: "character_user",
      kind: "preference",
      content: "用户喜欢在晚上喝咖啡",
      importance: 7,
      confidence: 0.9,
      sensitivity: "normal",
      sourceMessageIds: messageIds,
      extractorVersion: MEMORY_EXTRACTION_PROMPT_VERSION,
      embedding: null,
    });
    expect(fixture.memory.items[0]?.dedupeKey).toBe(buildDedupeKey("用户喜欢在晚上喝咖啡"));
    expect(llm.requests).toHaveLength(1);
    const request = llm.requests[0];
    expect(request?.system).toContain("不要记住");
    expect(request?.system).toContain('"memories"');
    expect(request?.messages[0]?.content).toContain("用户：");
    expect(request?.messages[0]?.content).toContain("角色：");
    expect(request?.messages[0]?.content).toContain("message-6");
  });

  it("skips candidates already stored for the same user and character", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    await seedMemory(fixture, "用户喜欢在晚上喝咖啡");
    const llm = new StubLlmProvider(
      extractionResponse([
        {
          kind: "preference",
          content: "用户喜欢在晚上喝咖啡。",
          importance: 7,
          confidence: 0.9,
          sensitivity: "normal",
        },
        {
          kind: "fact",
          content: "用户住在北京",
          importance: 5,
          confidence: 0.8,
          sensitivity: "normal",
        },
      ]),
    );

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({ status: "extracted", inserted: 1, duplicates: 1 });
    expect(fixture.memory.items).toHaveLength(2);
    expect(fixture.memory.items.map((memory) => memory.content)).toContain("用户住在北京");
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-6");
    expect(llm.requests[0]?.messages[0]?.content).toContain("用户喜欢在晚上喝咖啡");
  });

  it("skips near-duplicate candidates within one batch", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(
      extractionResponse([
        {
          kind: "preference",
          content: "用户喜欢喝冰美式咖啡",
          importance: 6,
          confidence: 0.8,
          sensitivity: "normal",
        },
        {
          kind: "preference",
          content: "用户喜欢喝冰美式咖啡啊",
          importance: 6,
          confidence: 0.8,
          sensitivity: "normal",
        },
      ]),
    );

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({ status: "extracted", inserted: 1, duplicates: 1 });
    expect(fixture.memory.items).toHaveLength(1);
  });

  it("advances the cursor even when nothing is extracted and only reads the latest window", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 16);
    const llm = new StubLlmProvider(extractionResponse([]));

    const result = await extract(createService(fixture, llm));

    expect(result).toEqual({
      status: "extracted",
      messageCount: 16,
      inserted: 0,
      duplicates: 0,
      relationshipSignals: {},
      traitSignals: [],
    });
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-16");
    const prompt = llm.requests[0]?.messages[0]?.content ?? "";
    expect(prompt).toContain("第3条消息");
    expect(prompt).toContain("第16条消息");
    expect(prompt).not.toContain("第1条消息");
  });

  it("embeds all inserted contents in a single provider call", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(
      extractionResponse([
        {
          kind: "preference",
          content: "用户喜欢在晚上喝咖啡",
          importance: 7,
          confidence: 0.9,
          sensitivity: "normal",
        },
        {
          kind: "fact",
          content: "用户住在北京",
          importance: 5,
          confidence: 0.8,
          sensitivity: "normal",
        },
      ]),
    );
    const calls: string[][] = [];
    const embeddingProvider: EmbeddingProvider = {
      dimensions: 2,
      embed: async (texts) => {
        calls.push(texts);
        return texts.map((text) => [text.length, 1]);
      },
    };

    await extract(createService(fixture, llm, embeddingProvider));

    expect(calls).toEqual([["用户喜欢在晚上喝咖啡", "用户住在北京"]]);
    expect(fixture.memory.items.map((memory) => memory.embedding)).toEqual([
      ["用户喜欢在晚上喝咖啡".length, 1],
      ["用户住在北京".length, 1],
    ]);
  });

  it("drops invalid candidate entries but keeps valid ones", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(
      extractionResponse([
        { kind: "unknown", content: "用户喜欢猫", importance: 5, confidence: 0.8 },
        {
          kind: "fact",
          content: "用户住在北京",
          importance: 5,
          confidence: 0.8,
          sensitivity: "normal",
        },
        { kind: "fact", content: "  ", importance: 5, confidence: 0.8, sensitivity: "normal" },
        {
          kind: "preference",
          content: "用户喜欢狗",
          importance: "高",
          confidence: 0.8,
          sensitivity: "normal",
        },
        {
          kind: "boundary",
          content: "用户不喜欢被追问",
          importance: 9,
          confidence: 0.8,
          sensitivity: "secret",
        },
      ]),
    );

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({ status: "extracted", inserted: 2, duplicates: 0 });
    expect(fixture.memory.items.map((memory) => memory.content)).toEqual([
      "用户住在北京",
      "用户不喜欢被追问",
    ]);
  });

  it("rounds and clamps importance and confidence", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(
      extractionResponse([
        {
          kind: "fact",
          content: "用户住在北京",
          importance: 7.6,
          confidence: 1.4,
          sensitivity: "normal",
        },
      ]),
    );

    await extract(createService(fixture, llm));

    expect(fixture.memory.items[0]).toMatchObject({ importance: 8, confidence: 1 });
  });

  it("throws when the model output is not JSON and keeps the cursor unchanged", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider("抱歉，我无法完成这个任务。");

    await expect(extract(createService(fixture, llm))).rejects.toThrow("JSON");
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
    expect(fixture.memory.items).toHaveLength(0);
  });

  it("propagates model failures without advancing the cursor", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider("", new Error("提供商不可用"));

    await expect(extract(createService(fixture, llm))).rejects.toThrow("提供商不可用");
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
  });

  it("rejects conversations that do not belong to the user", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6, "another-user");
    const llm = new StubLlmProvider(extractionResponse([]));

    await expect(extract(createService(fixture, llm))).rejects.toThrow("记忆抽取");
    expect(llm.requests).toHaveLength(0);
  });

  it("returns relationship and trait signals alongside memories", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const traitSignals = [
      {
        attributeId: "tsundere",
        direction: 1,
        strength: 5,
        kind: "explicit_preference",
        confidence: 0.8,
        note: "用户表示喜欢嘴硬心软的互动",
      },
      {
        attributeId: "gentle",
        direction: 1,
        strength: 3,
        kind: "praise",
        confidence: 0.7,
        note: "用户夸角色说话温柔",
      },
    ];
    const llm = new StubLlmProvider(
      extractionResponse([], {
        relationshipSignals: { familiarity: 2, trust: 1, affection: 3, tension: -1 },
        traitSignals,
      }),
    );

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({ status: "extracted", inserted: 0, duplicates: 0 });
    expect(result.relationshipSignals).toEqual({
      familiarity: 2,
      trust: 1,
      affection: 3,
      tension: -1,
    });
    expect(result.traitSignals).toEqual(traitSignals);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-6");
  });

  it("rounds and clamps relationship metrics while dropping non-numeric values", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(
      extractionResponse([], {
        relationshipSignals: { familiarity: 2.6, trust: 42, affection: -8.4, tension: "高" },
      }),
    );

    const result = await extract(createService(fixture, llm));

    expect(result.relationshipSignals).toEqual({ familiarity: 3, trust: 5, affection: -5 });
  });

  it("drops trait signals that violate the contract and keeps at most four", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const valid = (attributeId: string, note: string) => ({
      attributeId,
      direction: 1,
      strength: 5,
      kind: "inference",
      confidence: 0.6,
      note,
    });
    const llm = new StubLlmProvider(
      extractionResponse([], {
        traitSignals: [
          valid("invented_attribute", "编造属性"),
          { ...valid("tsundere", "方向错误"), direction: 0 },
          { ...valid("tsundere", "强度越界"), strength: 16 },
          { ...valid("tsundere", "强度非整数"), strength: 5.5 },
          { ...valid("tsundere", "类别错误"), kind: "unknown" },
          { ...valid("tsundere", "置信度越界"), confidence: 1.5 },
          {
            attributeId: "tsundere",
            direction: 1,
            strength: 5,
            kind: "inference",
            confidence: 0.6,
          },
          valid("tsundere", "有效1"),
          valid("gentle", "有效2"),
          valid("calm", "有效3"),
          valid("aloof", "有效4"),
          valid("shy", "有效5"),
        ],
      }),
    );

    const result = await extract(createService(fixture, llm));

    expect(result.traitSignals).toHaveLength(4);
    expect(result.traitSignals.map((signal) => signal.note)).toEqual([
      "有效1",
      "有效2",
      "有效3",
      "有效4",
    ]);
    expect(result.traitSignals[0]).toEqual(valid("tsundere", "有效1"));
  });

  it("treats malformed signal fields as empty without throwing", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(
      extractionResponse([], { relationshipSignals: "升温", traitSignals: "很强" }),
    );

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({
      status: "extracted",
      relationshipSignals: {},
      traitSignals: [],
    });
  });

  it("freezes curated attribute candidates and signal rules into the system prompt", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 6);
    const llm = new StubLlmProvider(extractionResponse([]));

    await extract(createService(fixture, llm));

    const system = llm.requests[0]?.system ?? "";
    expect(MEMORY_EXTRACTION_PROMPT_VERSION).toBe("m2-v2");
    for (const attribute of curatedAttributes) expect(system).toContain(attribute.id);
    expect(system).toContain("傲娇");
    expect(system).toContain("关系信号只反映本窗口内关系的变化");
    expect(system).toContain(
      "人格证据只在用户明确表达偏好、纠正、夸奖、负反馈，或线索清晰可强推断时输出",
    );
    expect(system).toContain('"relationshipSignals"');
    expect(system).toContain('"traitSignals"');
  });
});
