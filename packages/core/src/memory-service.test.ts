import { describe, expect, it } from "vitest";
import { buildMemoryDedupeKey } from "./memory-dedupe.ts";
import { CharacterService } from "./character-service.ts";
import { ChatServiceError } from "./errors.ts";
import { MemoryService } from "./memory-service.ts";
import type { Memory } from "./entities.ts";
import type { EmbeddingProvider } from "./ports.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER = "owner-1";
const OLD_CONTENT = "对方喜欢热牛奶。";
const NEW_CONTENT = "对方喜欢晚上喝热牛奶。";

interface SeedOptions {
  content?: string;
  dedupeKey?: string;
  embedding?: number[] | null;
  embeddingProvider?: EmbeddingProvider | null;
}

async function seed(options: SeedOptions = {}) {
  const fixture = createCoreFixture();
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const memory = new MemoryService({
    characters: fixture.repositories.characters,
    memory: fixture.repositories.memory,
    memoryDerivations: fixture.repositories.memoryDerivations,
    profileReviews: fixture.repositories.profileReviews,
    clock: fixture.clock,
    ...(options.embeddingProvider === undefined
      ? {}
      : { embeddingProvider: options.embeddingProvider }),
  });
  const character = await characters.create(OWNER, {
    name: "林晚",
    core: {
      description: "咖啡店店员。",
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
  });
  const content = options.content ?? OLD_CONTENT;
  const inserted = await fixture.repositories.memory.insert({
    id: "memory-1",
    userId: OWNER,
    characterId: character.id,
    conversationId: null,
    realm: "companion",
    scope: "character_user",
    kind: "preference",
    content,
    importance: 7,
    confidence: 0.8,
    sensitivity: "normal",
    sourceMessageIds: [],
    extractorVersion: "test",
    dedupeKey: options.dedupeKey ?? buildMemoryDedupeKey(content),
    embedding: options.embedding ?? null,
    createdAt: fixture.clock.now(),
    updatedAt: fixture.clock.now(),
  });
  return { fixture, characters, memory, character, inserted };
}

describe("MemoryService", () => {
  it("lists active memories for a character", async () => {
    const { memory, character } = await seed();
    const list = await memory.list(OWNER, character.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ content: OLD_CONTENT, kind: "preference" });
  });

  it("updates content and importance", async () => {
    const { memory, character, inserted } = await seed();
    const updated = await memory.update(OWNER, inserted.id, {
      content: NEW_CONTENT,
      importance: 9,
    });
    expect(updated).toMatchObject({ content: NEW_CONTENT, importance: 9 });
    await expect(memory.list(OWNER, character.id)).resolves.toHaveLength(1);
  });

  it("soft deletes memories", async () => {
    const { memory, character, inserted } = await seed();
    await memory.remove(OWNER, inserted.id);
    await expect(memory.list(OWNER, character.id)).resolves.toEqual([]);
  });

  it("hides memories from other users", async () => {
    const { memory, character, inserted } = await seed();
    await expect(memory.list("other", character.id)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(memory.update("other", inserted.id, { importance: 9 })).rejects.toBeInstanceOf(
      ChatServiceError,
    );
    await expect(memory.update("other", inserted.id, { importance: 9 })).rejects.toMatchObject({
      code: "memory_not_found",
    });
  });

  it("rebuilds the dedupe key and embedding when content changes", async () => {
    const calls: string[][] = [];
    const embeddingProvider: EmbeddingProvider = {
      dimensions: 3,
      embed: async (texts) => {
        calls.push(texts);
        return texts.map((text) => [text.length, 1, 0]);
      },
    };
    const { fixture, memory, inserted } = await seed({
      embedding: [0, 0, 1],
      embeddingProvider,
    });

    const updated = await memory.update(OWNER, inserted.id, { content: NEW_CONTENT });

    expect(updated.content).toBe(NEW_CONTENT);
    expect(fixture.repositories.memory.items[0]).toMatchObject({
      content: NEW_CONTENT,
      dedupeKey: buildMemoryDedupeKey(NEW_CONTENT),
      embedding: [NEW_CONTENT.length, 1, 0],
    });
    expect(calls).toEqual([[NEW_CONTENT]]);
  });

  it("invalidates the old embedding when no embedding provider is configured", async () => {
    const { fixture, memory, inserted } = await seed({ embedding: [0, 0, 1] });

    await memory.update(OWNER, inserted.id, { content: NEW_CONTENT });

    expect(fixture.repositories.memory.items[0]).toMatchObject({
      content: NEW_CONTENT,
      dedupeKey: buildMemoryDedupeKey(NEW_CONTENT),
      embedding: null,
    });
  });

  it("keeps the dedupe key and embedding when content is unchanged", async () => {
    const calls: string[][] = [];
    const embeddingProvider: EmbeddingProvider = {
      dimensions: 2,
      embed: async (texts) => {
        calls.push(texts);
        return texts.map(() => [1, 0]);
      },
    };
    const originalKey = buildMemoryDedupeKey(OLD_CONTENT);
    const { fixture, memory, inserted } = await seed({
      dedupeKey: originalKey,
      embedding: [0, 1],
      embeddingProvider,
    });

    const updated = await memory.update(OWNER, inserted.id, {
      content: OLD_CONTENT,
      importance: 9,
    });
    const repeated = await memory.update(OWNER, inserted.id, {
      content: OLD_CONTENT,
      importance: 10,
    });

    expect(updated.importance).toBe(9);
    expect(repeated.importance).toBe(10);
    expect(fixture.repositories.memory.items[0]).toMatchObject({
      dedupeKey: originalKey,
      embedding: [0, 1],
      importance: 10,
    });
    expect(calls).toEqual([]);
  });

  it("does not rebuild the dedupe key or embedding for non-content updates", async () => {
    const calls: string[][] = [];
    const embeddingProvider: EmbeddingProvider = {
      dimensions: 2,
      embed: async (texts) => {
        calls.push(texts);
        return texts.map(() => [1, 0]);
      },
    };
    const originalKey = buildMemoryDedupeKey(OLD_CONTENT);
    const { fixture, memory, inserted } = await seed({
      dedupeKey: originalKey,
      embedding: [0, 1],
      embeddingProvider,
    });

    const updated = await memory.update(OWNER, inserted.id, { importance: 8 });

    expect(updated.importance).toBe(8);
    expect(fixture.repositories.memory.items[0]).toMatchObject({
      dedupeKey: originalKey,
      embedding: [0, 1],
      importance: 8,
    });
    expect(calls).toEqual([]);
  });
});

interface DerivedSeed {
  id: string;
  kind?: Memory["kind"];
  sensitivity?: Memory["sensitivity"];
  status?: Memory["status"];
}

async function seedDerivedMemory(
  fixture: ReturnType<typeof createCoreFixture>,
  characterId: string,
  options: DerivedSeed,
) {
  return fixture.repositories.memory.insert({
    id: options.id,
    userId: OWNER,
    characterId,
    conversationId: null,
    realm: "companion",
    scope: "character_user",
    kind: options.kind ?? "summary",
    content: `${options.id} 正文`,
    importance: 6,
    confidence: 0.8,
    sensitivity: options.sensitivity ?? "normal",
    sourceMessageIds: [],
    extractorVersion: "test",
    dedupeKey: `derived:${options.id}`,
    embedding: null,
    createdAt: fixture.clock.now(),
    updatedAt: fixture.clock.now(),
  });
}

async function seedProfileReview(
  fixture: ReturnType<typeof createCoreFixture>,
  input: { id: string; characterId: string; memoryIds: string[] },
) {
  return fixture.repositories.profileReviews.insert({
    id: input.id,
    userId: OWNER,
    characterId: input.characterId,
    content: "画像审阅正文",
    memoryIds: input.memoryIds,
    sensitivity: "normal",
    status: "pending",
    createdAt: fixture.clock.now(),
    reviewedAt: null,
    invalidatedAt: null,
  });
}

describe("MemoryService derivation invalidation", () => {
  it("supersedes derived memories and invalidates profile reviews when the source is removed", async () => {
    const { fixture, memory, character, inserted } = await seed();
    await seedDerivedMemory(fixture, character.id, { id: "summary-1" });
    await seedDerivedMemory(fixture, character.id, { id: "unrelated-summary" });
    await fixture.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: inserted.id,
        kind: "conversation_summary",
        createdAt: fixture.clock.now(),
      },
    ]);
    await seedProfileReview(fixture, {
      id: "review-1",
      characterId: character.id,
      memoryIds: [inserted.id],
    });

    await memory.remove(OWNER, inserted.id);

    expect(fixture.repositories.memory.items.find((item) => item.id === "summary-1")?.status).toBe(
      "superseded",
    );
    expect(
      fixture.repositories.memory.items.find((item) => item.id === "unrelated-summary")?.status,
    ).toBe("active");
    expect(fixture.repositories.profileReviews.items[0]?.invalidatedAt).toEqual(
      fixture.clock.now(),
    );
    await expect(
      fixture.repositories.profileReviews.listPending(OWNER, character.id),
    ).resolves.toEqual([]);
  });

  it("supersedes the whole derivation chain", async () => {
    const { fixture, memory, character, inserted } = await seed();
    await seedDerivedMemory(fixture, character.id, { id: "summary-1" });
    await seedDerivedMemory(fixture, character.id, { id: "summary-2" });
    await fixture.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: inserted.id,
        kind: "conversation_summary",
        createdAt: fixture.clock.now(),
      },
      {
        derivedMemoryId: "summary-2",
        sourceMemoryId: "summary-1",
        kind: "conversation_summary",
        createdAt: fixture.clock.now(),
      },
    ]);

    await memory.remove(OWNER, inserted.id);

    expect(fixture.repositories.memory.items.find((item) => item.id === "summary-1")?.status).toBe(
      "superseded",
    );
    expect(fixture.repositories.memory.items.find((item) => item.id === "summary-2")?.status).toBe(
      "superseded",
    );
  });

  it("invalidates derivations when the source content is corrected", async () => {
    const { fixture, memory, character, inserted } = await seed();
    await seedDerivedMemory(fixture, character.id, { id: "summary-1" });
    await fixture.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: inserted.id,
        kind: "reflection",
        createdAt: fixture.clock.now(),
      },
    ]);
    await seedProfileReview(fixture, {
      id: "review-1",
      characterId: character.id,
      memoryIds: [inserted.id],
    });

    await memory.update(OWNER, inserted.id, { content: NEW_CONTENT });

    expect(fixture.repositories.memory.items.find((item) => item.id === "summary-1")?.status).toBe(
      "superseded",
    );
    await expect(
      fixture.repositories.profileReviews.listPending(OWNER, character.id),
    ).resolves.toEqual([]);
  });

  it("invalidates derivations when the source is soft deleted through update", async () => {
    const { fixture, memory, character, inserted } = await seed();
    await seedDerivedMemory(fixture, character.id, { id: "summary-1" });
    await fixture.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: inserted.id,
        kind: "reflection",
        createdAt: fixture.clock.now(),
      },
    ]);

    await memory.update(OWNER, inserted.id, { status: "deleted" });

    expect(fixture.repositories.memory.items.find((item) => item.id === "summary-1")?.status).toBe(
      "superseded",
    );
  });

  it("keeps derivations for non-content updates", async () => {
    const { fixture, memory, character, inserted } = await seed();
    await seedDerivedMemory(fixture, character.id, { id: "summary-1" });
    await fixture.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: inserted.id,
        kind: "conversation_summary",
        createdAt: fixture.clock.now(),
      },
    ]);
    await seedProfileReview(fixture, {
      id: "review-1",
      characterId: character.id,
      memoryIds: [inserted.id],
    });

    await memory.update(OWNER, inserted.id, { importance: 9 });

    expect(fixture.repositories.memory.items.find((item) => item.id === "summary-1")?.status).toBe(
      "active",
    );
    await expect(
      fixture.repositories.profileReviews.listPending(OWNER, character.id),
    ).resolves.toHaveLength(1);
  });

  it("invalidates profile reviews that reference a derived memory of the removed source", async () => {
    const { fixture, memory, character, inserted } = await seed();
    await seedDerivedMemory(fixture, character.id, { id: "summary-1" });
    await fixture.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: inserted.id,
        kind: "conversation_summary",
        createdAt: fixture.clock.now(),
      },
    ]);
    await seedProfileReview(fixture, {
      id: "review-1",
      characterId: character.id,
      memoryIds: ["summary-1"],
    });

    await memory.remove(OWNER, inserted.id);

    await expect(
      fixture.repositories.profileReviews.listPending(OWNER, character.id),
    ).resolves.toEqual([]);
  });

  it("is idempotent when the source is removed twice", async () => {
    const { fixture, memory, character, inserted } = await seed();
    await seedDerivedMemory(fixture, character.id, { id: "summary-1" });
    await fixture.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: "summary-1",
        sourceMemoryId: inserted.id,
        kind: "conversation_summary",
        createdAt: fixture.clock.now(),
      },
    ]);
    await seedProfileReview(fixture, {
      id: "review-1",
      characterId: character.id,
      memoryIds: [inserted.id],
    });

    await memory.remove(OWNER, inserted.id);
    const invalidatedAt = fixture.repositories.profileReviews.items[0]?.invalidatedAt;
    const derivedUpdatedAt = fixture.repositories.memory.items.find(
      (item) => item.id === "summary-1",
    )?.updatedAt;
    fixture.clock.advance(60_000);
    await memory.remove(OWNER, inserted.id);

    expect(fixture.repositories.profileReviews.items[0]?.invalidatedAt).toEqual(invalidatedAt);
    expect(
      fixture.repositories.memory.items.find((item) => item.id === "summary-1")?.updatedAt,
    ).toEqual(derivedUpdatedAt);
  });
});
