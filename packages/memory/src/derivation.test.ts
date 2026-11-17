import { describe, expect, it } from "vitest";
import type { MemorySensitivity } from "@secho/contracts";
import type { Memory, Message } from "@secho/core";
import { ConversationSummaryService } from "./consolidate.ts";
import { deriveSensitivity } from "./derivation.ts";
import { ProfileReviewService } from "./profile-review.ts";
import { DailyReflectionService } from "./reflect.ts";
import { createMemoryRetriever } from "./retriever.ts";
import {
  InMemoryCharacterRepository,
  InMemoryConversationRepository,
  InMemoryMemoryDerivationRepository,
  InMemoryMemoryRepository,
  InMemoryMessageRepository,
  InMemoryProfileReviewRepository,
  StubLlmProvider,
  createCharacterRecord,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const USER_ID = "user-1";
const CHARACTER_ID = "character-1";
const CONVERSATION_ID = "conversation-1";
const NOW = new Date("2026-02-15T00:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

interface Fixture {
  conversations: InMemoryConversationRepository;
  messages: InMemoryMessageRepository;
  memory: InMemoryMemoryRepository;
  memoryDerivations: InMemoryMemoryDerivationRepository;
  characters: InMemoryCharacterRepository;
  profileReviews: InMemoryProfileReviewRepository;
}

function createFixture(): Fixture {
  return {
    conversations: new InMemoryConversationRepository(),
    messages: new InMemoryMessageRepository(),
    memory: new InMemoryMemoryRepository(),
    memoryDerivations: new InMemoryMemoryDerivationRepository(),
    characters: new InMemoryCharacterRepository(),
    profileReviews: new InMemoryProfileReviewRepository(),
  };
}

function createServices(fixture: Fixture, llm: StubLlmProvider) {
  const llmResolver = { resolve: async () => ({ provider: llm, model: "derivation-model" }) };
  const clock = createFixedClock(NOW);
  return {
    summary: new ConversationSummaryService({
      conversations: fixture.conversations,
      messages: fixture.messages,
      memory: fixture.memory,
      memoryDerivations: fixture.memoryDerivations,
      llmResolver,
      ids: createSequentialIds("summary"),
      clock,
    }),
    reflection: new DailyReflectionService({
      characters: fixture.characters,
      memory: fixture.memory,
      memoryDerivations: fixture.memoryDerivations,
      llmResolver,
      ids: createSequentialIds("reflection"),
      clock,
    }),
    profileReview: new ProfileReviewService({
      characters: fixture.characters,
      memory: fixture.memory,
      profileReviews: fixture.profileReviews,
      llmResolver,
      ids: createSequentialIds("review"),
      clock,
    }),
  };
}

function createRetriever(fixture: Fixture) {
  return createMemoryRetriever({
    repository: fixture.memory,
    embeddingProvider: null,
    clock: createFixedClock(NOW),
  });
}

async function seedConversation(fixture: Fixture, messageCount: number): Promise<string[]> {
  await fixture.conversations.create({
    id: CONVERSATION_ID,
    ownerId: USER_ID,
    characterId: CHARACTER_ID,
    characterVersionId: "version-1",
    mode: "companion",
    title: null,
    createdAt: NOW,
  });
  const messageIds: string[] = [];
  let parentId: string | null = null;
  for (let index = 1; index <= messageCount; index += 1) {
    const message: Message = {
      id: `message-${index}`,
      conversationId: CONVERSATION_ID,
      parentId,
      senderType: index % 2 === 1 ? "user" : "character",
      senderId: index % 2 === 1 ? USER_ID : CHARACTER_ID,
      content: `第${index}条消息`,
      promptSnapshotId: null,
      createdAt: new Date(NOW.getTime() + index * 60_000),
    };
    await fixture.messages.insert(message);
    messageIds.push(message.id);
    parentId = message.id;
  }
  const lastMessageId = messageIds.at(-1);
  if (lastMessageId) await fixture.conversations.setActiveLeaf(CONVERSATION_ID, lastMessageId);
  return messageIds;
}

interface MemorySeed {
  id: string;
  content?: string;
  kind?: Memory["kind"];
  sensitivity?: MemorySensitivity;
  importance?: number;
  sourceMessageIds?: string[];
  status?: Memory["status"];
  scope?: Memory["scope"];
  conversationId?: string | null;
  updatedAt?: Date;
}

async function seedMemory(fixture: Fixture, input: MemorySeed): Promise<Memory> {
  const updatedAt = input.updatedAt ?? NOW;
  const memory = await fixture.memory.insert({
    id: input.id,
    userId: USER_ID,
    characterId: CHARACTER_ID,
    conversationId: input.conversationId ?? null,
    realm: "companion",
    scope: input.scope ?? "character_user",
    kind: input.kind ?? "fact",
    content: input.content ?? `记忆 ${input.id}`,
    importance: input.importance ?? 5,
    confidence: 0.9,
    sensitivity: input.sensitivity ?? "normal",
    sourceMessageIds: input.sourceMessageIds ?? [],
    extractorVersion: "m2-consolidate-v1",
    dedupeKey: `memory:${input.id}`,
    embedding: null,
    createdAt: updatedAt,
    updatedAt,
  });
  if (input.status !== undefined && input.status !== "active")
    await fixture.memory.update(memory.id, { status: input.status }, updatedAt);
  return memory;
}

function seedCharacter(fixture: Fixture): void {
  fixture.characters.insert(createCharacterRecord(CHARACTER_ID, USER_ID, NOW));
}

function summarize(fixture: Fixture, llm = new StubLlmProvider("滚动摘要正文")) {
  return createServices(fixture, llm).summary.autoSummarize({
    conversationId: CONVERSATION_ID,
    userId: USER_ID,
    characterId: CHARACTER_ID,
  });
}

function reflect(fixture: Fixture, llm = new StubLlmProvider("最近关于你的三件事")) {
  return createServices(fixture, llm).reflection.reflect({
    userId: USER_ID,
    characterId: CHARACTER_ID,
  });
}

function generateProfileReview(fixture: Fixture, llm = new StubLlmProvider("画像正文")) {
  return createServices(fixture, llm).profileReview.generateWeekly({
    userId: USER_ID,
    characterId: CHARACTER_ID,
  });
}

describe("deriveSensitivity", () => {
  it("returns normal without sources and the highest level otherwise", () => {
    expect(deriveSensitivity([])).toBe("normal");
    expect(deriveSensitivity([{ sensitivity: "normal" }, { sensitivity: "normal" }])).toBe(
      "normal",
    );
    expect(deriveSensitivity([{ sensitivity: "normal" }, { sensitivity: "sensitive" }])).toBe(
      "sensitive",
    );
    expect(
      deriveSensitivity([
        { sensitivity: "sensitive" },
        { sensitivity: "secret" },
        { sensitivity: "normal" },
      ]),
    ).toBe("secret");
  });
});

describe("conversation summary sensitivity propagation", () => {
  it("promotes a summary derived from a secret memory and records the derivation", async () => {
    const fixture = createFixture();
    const messageIds = await seedConversation(fixture, 30);
    await seedMemory(fixture, {
      id: "secret-fact",
      sensitivity: "secret",
      sourceMessageIds: [messageIds[3] ?? ""],
    });

    const result = await summarize(fixture);

    expect(result).toEqual({
      status: "summarized",
      summaryId: "summary-1",
      messageCount: 30,
    });
    const summary = fixture.memory.items.find((memory) => memory.id === "summary-1");
    expect(summary?.sensitivity).toBe("secret");
    expect(fixture.memoryDerivations.items).toEqual([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: "secret-fact",
        kind: "conversation_summary",
        createdAt: NOW,
      },
    ]);
    const retrieved = await createRetriever(fixture).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      conversationId: CONVERSATION_ID,
      realm: "companion",
      query: "第1条消息",
    });
    expect(retrieved.map((memory) => memory.id)).not.toContain("summary-1");
  });

  it("keeps a summary without matching sources normal, records no derivation and stays retrievable", async () => {
    const fixture = createFixture();
    const messageIds = await seedConversation(fixture, 30);
    await seedMemory(fixture, {
      id: "outside-window",
      sensitivity: "secret",
      sourceMessageIds: ["message-outside"],
    });
    await seedMemory(fixture, {
      id: "superseded-in-window",
      sensitivity: "secret",
      sourceMessageIds: [messageIds[5] ?? ""],
      status: "superseded",
    });

    const result = await summarize(fixture);

    expect(result).toEqual({
      status: "summarized",
      summaryId: "summary-1",
      messageCount: 30,
    });
    const summary = fixture.memory.items.find((memory) => memory.id === "summary-1");
    expect(summary?.sensitivity).toBe("normal");
    expect(fixture.memoryDerivations.items).toEqual([]);
    const retrieved = await createRetriever(fixture).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      conversationId: CONVERSATION_ID,
      realm: "companion",
      query: "第1条消息",
    });
    expect(retrieved.map((memory) => memory.id)).toContain("summary-1");
  });

  it("inherits the previous summary as a source and keeps the derivation chain", async () => {
    const fixture = createFixture();
    const messageIds = await seedConversation(fixture, 100);
    await seedMemory(fixture, {
      id: "previous-summary",
      kind: "summary",
      scope: "conversation",
      conversationId: CONVERSATION_ID,
      sensitivity: "secret",
      sourceMessageIds: messageIds.slice(0, 50),
      updatedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
    });
    fixture.memoryDerivations.items.push({
      derivedMemoryId: "previous-summary",
      sourceMemoryId: "secret-root",
      kind: "conversation_summary",
      createdAt: new Date(NOW.getTime() - 2 * HOUR_MS),
    });

    const result = await summarize(fixture);

    expect(result).toEqual({
      status: "summarized",
      summaryId: "summary-1",
      messageCount: 40,
    });
    const summary = fixture.memory.items.find((memory) => memory.id === "summary-1");
    expect(summary?.sensitivity).toBe("secret");
    expect(
      fixture.memoryDerivations.items.filter((item) => item.derivedMemoryId === "summary-1"),
    ).toEqual([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: "previous-summary",
        kind: "conversation_summary",
        createdAt: NOW,
      },
    ]);
  });
});

describe("reflection sensitivity propagation", () => {
  it("promotes a reflection derived from a secret memory and records derivations", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "fact", importance: 3 });
    await seedMemory(fixture, { id: "secret-fact", sensitivity: "secret", importance: 9 });

    const result = await reflect(fixture);

    expect(result).toEqual({ status: "reflected", summaryId: "reflection-1" });
    const reflection = fixture.memory.items.find((memory) => memory.id === "reflection-1");
    expect(reflection?.sensitivity).toBe("secret");
    expect(
      fixture.memoryDerivations.items
        .filter((item) => item.derivedMemoryId === "reflection-1")
        .map((item) => [item.sourceMemoryId, item.kind])
        .sort(),
    ).toEqual([
      ["fact", "reflection"],
      ["secret-fact", "reflection"],
    ]);
    const retrieved = await createRetriever(fixture).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      conversationId: CONVERSATION_ID,
      realm: "companion",
      query: "记忆 secret-fact",
    });
    expect(retrieved.map((memory) => memory.id)).not.toContain("reflection-1");
  });

  it("keeps a reflection from normal memories retrievable and normal", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "fact", importance: 5 });
    await seedMemory(fixture, { id: "preference", kind: "preference", importance: 4 });

    const result = await reflect(fixture);

    expect(result).toEqual({ status: "reflected", summaryId: "reflection-1" });
    const reflection = fixture.memory.items.find((memory) => memory.id === "reflection-1");
    expect(reflection?.sensitivity).toBe("normal");
    expect(
      fixture.memoryDerivations.items.filter((item) => item.derivedMemoryId === "reflection-1"),
    ).toHaveLength(2);
    const retrieved = await createRetriever(fixture).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      conversationId: CONVERSATION_ID,
      realm: "companion",
      query: "记忆 fact",
    });
    expect(retrieved.map((memory) => memory.id)).toContain("reflection-1");
  });
});

describe("profile review sensitivity propagation", () => {
  it("marks the review sensitivity from used memories without writing memory derivations", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "normal-fact", sensitivity: "normal" });
    await seedMemory(fixture, { id: "sensitive-fact", sensitivity: "sensitive", importance: 8 });

    const result = await generateProfileReview(fixture);

    expect(result).toEqual({ status: "generated", reviewId: "review-1" });
    const review = fixture.profileReviews.items[0];
    expect(review).toMatchObject({
      id: "review-1",
      sensitivity: "sensitive",
      memoryIds: ["sensitive-fact", "normal-fact"],
      invalidatedAt: null,
      status: "pending",
    });
    expect(fixture.memoryDerivations.items).toEqual([]);
  });
});
