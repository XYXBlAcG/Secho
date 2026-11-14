import { describe, expect, it } from "vitest";
import type { MemoryKind, MemorySensitivity } from "@secho/contracts";
import type { EmbeddingProvider, Memory } from "@secho/core";
import { buildDedupeKey } from "./dedupe.ts";
import { createMemoryRetriever } from "./retriever.ts";
import { InMemoryMemoryRepository, createFixedClock } from "./testing/in-memory.ts";

const USER_ID = "user-1";
const CHARACTER_ID = "character-1";
const NOW = new Date("2026-02-15T00:00:00.000Z");

interface MemoryInput {
  id: string;
  content: string;
  importance?: number;
  kind?: MemoryKind;
  sensitivity?: MemorySensitivity;
  embedding?: number[] | null;
  updatedAt?: Date;
}

async function seedMemory(
  repository: InMemoryMemoryRepository,
  input: MemoryInput,
): Promise<Memory> {
  const updatedAt = input.updatedAt ?? NOW;
  return repository.insert({
    id: input.id,
    userId: USER_ID,
    characterId: CHARACTER_ID,
    conversationId: null,
    scope: "character_user",
    kind: input.kind ?? "fact",
    content: input.content,
    importance: input.importance ?? 5,
    confidence: 0.9,
    sensitivity: input.sensitivity ?? "normal",
    sourceMessageIds: [],
    extractorVersion: "m2-v1",
    dedupeKey: buildDedupeKey(input.content),
    embedding: input.embedding ?? null,
    createdAt: updatedAt,
    updatedAt,
  });
}

function createRetriever(
  repository: InMemoryMemoryRepository,
  options: {
    embeddingProvider?: EmbeddingProvider | null;
    maxResults?: number;
    minScore?: number;
  } = {},
) {
  return createMemoryRetriever({
    repository,
    embeddingProvider: options.embeddingProvider ?? null,
    clock: createFixedClock(NOW),
    ...(options.maxResults === undefined ? {} : { maxResults: options.maxResults }),
    ...(options.minScore === undefined ? {} : { minScore: options.minScore }),
  });
}

describe("createMemoryRetriever", () => {
  it("ranks memories by the weighted score", async () => {
    const repository = new InMemoryMemoryRepository();
    await seedMemory(repository, { id: "relevant", content: "用户喜欢喝咖啡", importance: 8 });
    await seedMemory(repository, { id: "unrelated", content: "用户住在北京", importance: 10 });

    const memories = await createRetriever(repository).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      query: "咖啡",
    });

    expect(memories.map((memory) => memory.id)).toEqual(["relevant", "unrelated"]);
  });

  it("never returns secret memories", async () => {
    const repository = new InMemoryMemoryRepository();
    await seedMemory(repository, { id: "normal", content: "用户喜欢喝咖啡" });
    await seedMemory(repository, {
      id: "secret",
      content: "用户的银行卡密码",
      sensitivity: "secret",
    });

    const memories = await createRetriever(repository).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      query: "咖啡 密码",
    });

    expect(memories.map((memory) => memory.id)).toEqual(["normal"]);
    expect(repository.items.find((memory) => memory.id === "secret")?.lastAccessedAt).toBeNull();
  });

  it("keeps boundary memories even below minScore and caps them at three by importance", async () => {
    const repository = new InMemoryMemoryRepository();
    await seedMemory(repository, {
      id: "boundary-1",
      content: "用户不允许被叫小名",
      kind: "boundary",
      importance: 2,
    });
    await seedMemory(repository, {
      id: "boundary-2",
      content: "用户不接受深夜消息",
      kind: "boundary",
      importance: 9,
    });
    await seedMemory(repository, {
      id: "boundary-3",
      content: "用户讨厌被追问",
      kind: "boundary",
      importance: 5,
    });
    await seedMemory(repository, {
      id: "boundary-4",
      content: "用户要求保持距离",
      kind: "boundary",
      importance: 7,
    });
    await seedMemory(repository, { id: "fact", content: "用户住在北京", importance: 9 });

    const memories = await createRetriever(repository, { minScore: 0.95 }).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      query: "咖啡",
    });

    expect(memories.map((memory) => memory.id)).toEqual(["boundary-2", "boundary-4", "boundary-3"]);
  });

  it("applies MMR to keep results diverse", async () => {
    const repository = new InMemoryMemoryRepository();
    await seedMemory(repository, {
      id: "alpha",
      content: "alpha",
      importance: 8,
      embedding: [1, 0],
    });
    await seedMemory(repository, {
      id: "beta",
      content: "beta",
      importance: 8,
      embedding: [1, 0],
    });
    await seedMemory(repository, {
      id: "gamma",
      content: "gamma",
      importance: 5,
      embedding: [0, 1],
    });
    const embeddingProvider: EmbeddingProvider = {
      dimensions: 2,
      embed: async () => [[1, 0]],
    };

    const memories = await createRetriever(repository, {
      embeddingProvider,
      maxResults: 2,
    }).retrieve({ userId: USER_ID, characterId: CHARACTER_ID, query: "推荐话题" });

    expect(memories.map((memory) => memory.id)).toEqual(["alpha", "gamma"]);
  });

  it("filters memories below minScore", async () => {
    const repository = new InMemoryMemoryRepository();
    await seedMemory(repository, { id: "relevant", content: "用户喜欢喝咖啡", importance: 8 });
    await seedMemory(repository, { id: "weak", content: "用户住在北京", importance: 1 });

    const memories = await createRetriever(repository, { minScore: 0.6 }).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      query: "咖啡",
    });

    expect(memories.map((memory) => memory.id)).toEqual(["relevant"]);
  });

  it("caps results at maxResults", async () => {
    const repository = new InMemoryMemoryRepository();
    for (let index = 1; index <= 8; index += 1)
      await seedMemory(repository, {
        id: `memory-${index}`,
        content: `用户喜欢咖啡编号${index}`,
        importance: 8,
      });

    const memories = await createRetriever(repository, { maxResults: 3 }).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      query: "咖啡",
    });

    expect(memories).toHaveLength(3);
  });

  it("touches accessed memories and ignores touch failures", async () => {
    const repository = new InMemoryMemoryRepository();
    await seedMemory(repository, { id: "visited", content: "用户喜欢喝咖啡" });
    await seedMemory(repository, { id: "skipped", content: "用户住在北京", sensitivity: "secret" });
    await createRetriever(repository).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      query: "咖啡",
    });

    expect(repository.items[0]?.lastAccessedAt).toEqual(NOW);
    expect(repository.items[1]?.lastAccessedAt).toBeNull();

    class FailingTouchRepository extends InMemoryMemoryRepository {
      override async touchAccessed(): Promise<void> {
        throw new Error("数据库不可用");
      }
    }
    const failing = new FailingTouchRepository();
    await seedMemory(failing, { id: "visited", content: "用户喜欢喝咖啡" });

    const memories = await createRetriever(failing).retrieve({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      query: "咖啡",
    });

    expect(memories.map((memory) => memory.id)).toEqual(["visited"]);
  });
});
