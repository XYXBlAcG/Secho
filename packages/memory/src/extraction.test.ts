import { llmMessageText } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { curatedAttributes } from "@secho/attributes";
import type { LlmProvider, LlmRequest, LlmTextResult, LlmUsage } from "@secho/contracts";
import type { EmbeddingProvider, Memory, Message } from "@secho/core";
import { buildMemoryDedupeKey } from "@secho/core";
import { MEMORY_EXTRACTION_PROMPT_VERSION, MemoryExtractionService } from "./extraction.ts";
import type { MemoryExtractionResult } from "./extraction.ts";
import {
  InMemoryConversationRepository,
  InMemoryMemoryExtractionRunRepository,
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

const DEFAULT_USAGE: LlmUsage = {
  inputTokens: 10,
  outputTokens: 5,
  totalTokens: 15,
  latencyMs: 5,
};

interface Fixture {
  memory: InMemoryMemoryRepository;
  conversations: InMemoryConversationRepository;
  messages: InMemoryMessageRepository;
  extractionRuns: InMemoryMemoryExtractionRunRepository;
}

function createFixture(): Fixture {
  return {
    memory: new InMemoryMemoryRepository(),
    conversations: new InMemoryConversationRepository(),
    messages: new InMemoryMessageRepository(),
    extractionRuns: new InMemoryMemoryExtractionRunRepository(),
  };
}

class ScriptedLlmProvider implements LlmProvider {
  readonly requests: LlmRequest[] = [];
  private readonly script: Array<string | Error>;

  constructor(script: Array<string | Error>) {
    this.script = [...script];
  }

  async generateText(request: LlmRequest): Promise<LlmTextResult> {
    this.requests.push(request);
    const next = this.script.shift();
    if (next === undefined) throw new Error("测试脚本已耗尽");
    if (next instanceof Error) throw next;
    return { text: next, usage: DEFAULT_USAGE };
  }

  async generateObject(): Promise<never> {
    throw new Error("ScriptedLlmProvider 不支持 generateObject");
  }
}

function createService(
  fixture: Fixture,
  llm: LlmProvider,
  embeddingProvider: EmbeddingProvider | null = null,
): MemoryExtractionService {
  return new MemoryExtractionService({
    repositories: {
      memory: fixture.memory,
      conversations: fixture.conversations,
      messages: fixture.messages,
      extractionRuns: fixture.extractionRuns,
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
    realm: "companion",
    scope: "character_user",
    kind: "fact",
    content,
    importance: 6,
    confidence: 0.9,
    sensitivity: "normal",
    sourceMessageIds: [],
    extractorVersion: "m2-v1",
    dedupeKey: buildMemoryDedupeKey(content),
    embedding: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function extractionResponse(memories: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ memories, ...extra });
}

function memoryCandidate(content: string) {
  return {
    kind: "fact",
    content,
    importance: 5,
    confidence: 0.8,
    sensitivity: "normal",
  };
}

function requestWindowIds(request: LlmRequest | undefined): string[] {
  const content = request?.messages[0] ? llmMessageText(request.messages[0]) : "";
  const match = content.match(/窗口消息 ID：(.+)$/);
  return match?.[1]?.split(", ") ?? [];
}

function requestContext(request: LlmRequest | undefined): string {
  const content = request?.messages[0] ? llmMessageText(request.messages[0]) : "";
  const markerIndex = content.indexOf("待抽取窗口：");
  return markerIndex < 0 ? "" : content.slice(0, markerIndex);
}

function requestWindow(request: LlmRequest | undefined): string {
  const content = request?.messages[0] ? llmMessageText(request.messages[0]) : "";
  const markerIndex = content.indexOf("待抽取窗口：");
  return markerIndex < 0 ? "" : content.slice(markerIndex);
}

async function extract(service: MemoryExtractionService): Promise<MemoryExtractionResult> {
  return service.extract({
    conversationId: CONVERSATION_ID,
    userId: USER_ID,
    characterId: CHARACTER_ID,
  });
}

async function applyAllPendingRuns(fixture: Fixture): Promise<string[]> {
  const pending = await fixture.extractionRuns.findPendingByConversation(CONVERSATION_ID);
  for (const run of pending) {
    await fixture.extractionRuns.markApplied(run.id, NOW);
    await fixture.conversations.setMemoryCursor(run.conversationId, run.windowEndMessageId);
  }
  return pending.map((run) => run.id);
}

describe("MemoryExtractionService.extract", () => {
  it("skips without calling the model when fewer than six messages are new", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 5);
    const llm = new StubLlmProvider(extractionResponse([]));

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({
      status: "skipped",
      runIds: [],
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

  it("extracts memories, inserts them with provenance and keeps a pending run", async () => {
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

    expect(result).toMatchObject({
      status: "extracted",
      messageCount: 6,
      inserted: 2,
      duplicates: 0,
      relationshipSignals: {},
      traitSignals: [],
    });
    expect(result.runIds).toHaveLength(1);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
    const pending = await fixture.extractionRuns.findPendingByConversation(CONVERSATION_ID);
    expect(pending[0]).toMatchObject({
      windowEndMessageId: "message-6",
      payload: { sourceMessageIds: messageIds },
    });
    await applyAllPendingRuns(fixture);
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
    expect(fixture.memory.items[0]?.dedupeKey).toBe(buildMemoryDedupeKey("用户喜欢在晚上喝咖啡"));
    expect(llm.requests).toHaveLength(1);
    const request = llm.requests[0];
    expect(request?.system).toContain("不要记住");
    expect(request?.system).toContain('"memories"');
    expect(request?.messages[0]?.content).toContain("用户：");
    expect(request?.messages[0]?.content).toContain("角色：");
    expect(requestWindowIds(request)).toEqual(messageIds);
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
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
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

  it("processes the earliest backlog batch first and keeps consuming until fewer than six remain", async () => {
    const fixture = createFixture();
    const messageIds = await seedConversation(fixture, 20);
    const llm = new ScriptedLlmProvider([extractionResponse([]), extractionResponse([])]);

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({
      status: "extracted",
      messageCount: 20,
      inserted: 0,
      duplicates: 0,
      relationshipSignals: {},
      traitSignals: [],
    });
    expect(result.runIds).toHaveLength(2);
    expect(llm.requests).toHaveLength(2);
    expect(requestWindowIds(llm.requests[0])).toEqual(messageIds.slice(0, 12));
    expect(requestContext(llm.requests[0])).toBe("");
    expect(requestWindowIds(llm.requests[1])).toEqual(messageIds.slice(12));
    expect(requestContext(llm.requests[1])).toContain("第11条消息");
    expect(requestContext(llm.requests[1])).toContain("第12条消息");
    expect(requestWindow(llm.requests[1])).not.toContain("第11条消息");
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
    await applyAllPendingRuns(fixture);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-20");
  });

  it("resumes from the stored cursor after a restart", async () => {
    const fixture = createFixture();
    const messageIds = await seedConversation(fixture, 20);
    await fixture.conversations.setMemoryCursor(CONVERSATION_ID, "message-12");
    const llm = new StubLlmProvider(extractionResponse([]));

    const result = await extract(createService(fixture, llm));

    expect(result).toMatchObject({ status: "extracted", messageCount: 8 });
    expect(llm.requests).toHaveLength(1);
    expect(requestWindowIds(llm.requests[0])).toEqual(messageIds.slice(12));
    expect(requestContext(llm.requests[0])).toContain("第11条消息");
    expect(requestContext(llm.requests[0])).toContain("第12条消息");
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-12");
    await applyAllPendingRuns(fixture);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-20");
  });

  it("consumes at most five batches per run and leaves the rest to the next run", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 70);
    const firstLlm = new ScriptedLlmProvider(
      Array.from({ length: 5 }, () => extractionResponse([])),
    );

    const first = await extract(createService(fixture, firstLlm));

    expect(firstLlm.requests).toHaveLength(5);
    expect(first).toMatchObject({ status: "extracted", messageCount: 60 });
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
    await applyAllPendingRuns(fixture);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-60");

    const secondLlm = new ScriptedLlmProvider([extractionResponse([])]);
    const second = await extract(createService(fixture, secondLlm));

    expect(secondLlm.requests).toHaveLength(1);
    expect(second).toMatchObject({ status: "extracted", messageCount: 10 });
    await applyAllPendingRuns(fixture);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-70");
  });

  it("starts from the first unprocessed position when the cursor is not on the active path", async () => {
    const fixture = createFixture();
    const messageIds = await seedConversation(fixture, 6);
    await fixture.conversations.setMemoryCursor(CONVERSATION_ID, "message-not-on-path");
    const llm = new StubLlmProvider(extractionResponse([]));

    await extract(createService(fixture, llm));

    expect(requestWindowIds(llm.requests[0])).toEqual(messageIds);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-not-on-path");
    await applyAllPendingRuns(fixture);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-6");
  });

  it("keeps a pending run when a later batch fails", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 20);
    const failing = new ScriptedLlmProvider([
      extractionResponse([memoryCandidate("用户住在北京")]),
      new Error("提供商不可用"),
    ]);

    await expect(extract(createService(fixture, failing))).rejects.toThrow("提供商不可用");

    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
    expect(fixture.memory.items.map((memory) => memory.content)).toEqual(["用户住在北京"]);

    const retry = new ScriptedLlmProvider([extractionResponse([])]);
    const resumed = await extract(createService(fixture, retry));

    expect(resumed.status).toBe("pending");
    expect(resumed.runIds).toHaveLength(1);
    expect(retry.requests).toHaveLength(0);
    await applyAllPendingRuns(fixture);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-12");

    const next = await extract(createService(fixture, retry));

    expect(next).toMatchObject({ status: "extracted", messageCount: 8 });
    await applyAllPendingRuns(fixture);
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBe("message-20");
  });

  it("aggregates relationship and trait signals across batches", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 20);
    const firstSignals = {
      relationshipSignals: { familiarity: 2, trust: 1 },
      traitSignals: [
        {
          attributeId: "tsundere",
          direction: 1,
          strength: 5,
          kind: "explicit_preference",
          confidence: 0.8,
          note: "第一批证据",
        },
      ],
    };
    const secondSignals = {
      relationshipSignals: { familiarity: 3, affinity: 9, tension: -1 },
      traitSignals: [
        {
          attributeId: "gentle",
          direction: 1,
          strength: 3,
          kind: "praise",
          confidence: 0.7,
          note: "第二批证据",
        },
      ],
    };
    const llm = new ScriptedLlmProvider([
      extractionResponse([], firstSignals),
      extractionResponse([], secondSignals),
    ]);

    const result = await extract(createService(fixture, llm));

    expect(result.relationshipSignals).toEqual({ familiarity: 5, trust: 1, tension: -1 });
    expect(result.traitSignals.map((signal) => signal.note)).toEqual(["第一批证据", "第二批证据"]);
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
    expect(fixture.conversations.items[0]?.memoryCursorMessageId).toBeNull();
    const pending = await fixture.extractionRuns.findPendingByConversation(CONVERSATION_ID);
    expect(pending[0]?.payload.relationshipSignals).toEqual({
      familiarity: 2,
      trust: 1,
      affection: 3,
      tension: -1,
    });
    expect(pending[0]?.payload.traitSignals).toEqual(traitSignals);
    await applyAllPendingRuns(fixture);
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
