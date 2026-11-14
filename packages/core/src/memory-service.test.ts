import { describe, expect, it } from "vitest";
import { CharacterService } from "./character-service.ts";
import { ChatServiceError } from "./errors.ts";
import { MemoryService } from "./memory-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER = "owner-1";

async function seed() {
  const fixture = createCoreFixture();
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    addresses: fixture.repositories.addresses,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const memory = new MemoryService({
    characters: fixture.repositories.characters,
    memory: fixture.repositories.memory,
    clock: fixture.clock,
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
  const inserted = await fixture.repositories.memory.insert({
    id: "memory-1",
    userId: OWNER,
    characterId: character.id,
    conversationId: null,
    scope: "character_user",
    kind: "preference",
    content: "对方喜欢热牛奶。",
    importance: 7,
    confidence: 0.8,
    sensitivity: "normal",
    sourceMessageIds: [],
    extractorVersion: "test",
    dedupeKey: "dedupe-1",
    embedding: null,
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
    expect(list[0]).toMatchObject({ content: "对方喜欢热牛奶。", kind: "preference" });
  });

  it("updates content and importance", async () => {
    const { memory, character, inserted } = await seed();
    const updated = await memory.update(OWNER, inserted.id, {
      content: "对方喜欢晚上喝热牛奶。",
      importance: 9,
    });
    expect(updated).toMatchObject({ content: "对方喜欢晚上喝热牛奶。", importance: 9 });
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
});
