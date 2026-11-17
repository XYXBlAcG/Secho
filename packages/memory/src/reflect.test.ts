import { llmMessageText } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import type { Memory } from "@secho/core";
import { DailyReflectionService } from "./reflect.ts";
import {
  InMemoryCharacterRepository,
  InMemoryMemoryDerivationRepository,
  InMemoryMemoryRepository,
  StubLlmProvider,
  createCharacterRecord,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const USER_ID = "user-1";
const CHARACTER_ID = "character-1";
const NOW = new Date("2026-02-15T00:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

interface Fixture {
  characters: InMemoryCharacterRepository;
  memory: InMemoryMemoryRepository;
}

function createFixture(): Fixture {
  return {
    characters: new InMemoryCharacterRepository(),
    memory: new InMemoryMemoryRepository(),
  };
}

function createService(fixture: Fixture, llm: StubLlmProvider): DailyReflectionService {
  return new DailyReflectionService({
    characters: fixture.characters,
    memory: fixture.memory,
    memoryDerivations: new InMemoryMemoryDerivationRepository(),
    llmResolver: { resolve: async () => ({ provider: llm, model: "reflection-model" }) },
    ids: createSequentialIds("generated"),
    clock: createFixedClock(NOW),
  });
}

function seedCharacter(fixture: Fixture, ownerId = USER_ID): void {
  fixture.characters.insert(createCharacterRecord(CHARACTER_ID, ownerId, NOW));
}

async function seedMemory(
  fixture: Fixture,
  input: {
    id: string;
    content: string;
    importance?: number;
    kind?: Memory["kind"];
    sourceMessageIds?: string[];
    dedupeKey?: string;
    updatedAt?: Date;
  },
): Promise<Memory> {
  const updatedAt = input.updatedAt ?? NOW;
  return fixture.memory.insert({
    id: input.id,
    userId: USER_ID,
    characterId: CHARACTER_ID,
    conversationId: null,
    realm: "companion",
    scope: "character_user",
    kind: input.kind ?? "fact",
    content: input.content,
    importance: input.importance ?? 5,
    confidence: 0.9,
    sensitivity: "normal",
    sourceMessageIds: input.sourceMessageIds ?? [],
    extractorVersion: "m2-consolidate-v1",
    dedupeKey: input.dedupeKey ?? `memory:${input.id}`,
    embedding: null,
    createdAt: updatedAt,
    updatedAt,
  });
}

function reflect(service: DailyReflectionService) {
  return service.reflect({ userId: USER_ID, characterId: CHARACTER_ID });
}

describe("DailyReflectionService.reflect", () => {
  it("skips when there are no fact, preference, boundary, episode or promise memories", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "summary", content: "旧摘要", kind: "summary" });
    await seedMemory(fixture, {
      id: "relationship",
      content: "关系事件",
      kind: "relationship_event",
    });
    const llm = new StubLlmProvider("不应调用");

    const result = await reflect(createService(fixture, llm));

    expect(result).toEqual({ status: "skipped" });
    expect(llm.requests).toHaveLength(0);
    expect(fixture.memory.items).toHaveLength(2);
  });

  it("refines the top 20 memories by importance into a cleaned and truncated reflection", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    for (let index = 1; index <= 20; index += 1)
      await seedMemory(fixture, {
        id: `memory-${index}`,
        content: `记忆${index}`,
        importance: 7,
        sourceMessageIds: [`source-${index}`],
      });
    for (let index = 1; index <= 5; index += 1)
      await seedMemory(fixture, {
        id: `low-${index}`,
        content: `低重要性${index}`,
        importance: 2,
        sourceMessageIds: [`low-source-${index}`],
      });
    const llm = new StubLlmProvider(`\`\`\`\n${"反".repeat(300)}\n\`\`\``);

    const result = await reflect(createService(fixture, llm));

    expect(result).toEqual({ status: "reflected", summaryId: "generated-1" });
    expect(llm.requests).toHaveLength(1);
    const request = llm.requests[0];
    expect(request?.model).toBe("reflection-model");
    expect(request?.temperature).toBe(0.2);
    expect(request?.system).toContain("三件事");
    expect(request?.system).toContain("120");
    const prompt = request?.messages[0] ? llmMessageText(request.messages[0]) : "";
    expect(prompt).toContain("记忆1");
    expect(prompt).toContain("记忆20");
    expect(prompt).not.toContain("低重要性1");
    expect(prompt.indexOf("记忆1")).toBeLessThan(prompt.indexOf("记忆20"));
    const reflection = fixture.memory.items.find((memory) => memory.id === "generated-1");
    expect(reflection).toMatchObject({
      userId: USER_ID,
      characterId: CHARACTER_ID,
      conversationId: null,
      realm: "companion",
      scope: "character_user",
      kind: "summary",
      content: "反".repeat(120),
      importance: 6,
      confidence: 0.8,
      sensitivity: "normal",
      status: "active",
      sourceMessageIds: Array.from({ length: 20 }, (_, index) => `source-${index + 1}`),
      extractorVersion: "m2-consolidate-v1",
      dedupeKey: `reflection:${USER_ID}:${CHARACTER_ID}`,
      embedding: null,
    });
  });

  it("skips when an active reflection was updated within the last 24 hours", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "fact", content: "用户喜欢猫" });
    await seedMemory(fixture, {
      id: "recent-reflection",
      content: "旧反思",
      kind: "summary",
      dedupeKey: `reflection:${USER_ID}:${CHARACTER_ID}`,
      updatedAt: new Date(NOW.getTime() - 23 * HOUR_MS),
    });
    const llm = new StubLlmProvider("不应调用");

    const result = await reflect(createService(fixture, llm));

    expect(result).toEqual({ status: "skipped" });
    expect(llm.requests).toHaveLength(0);
    expect(fixture.memory.items).toHaveLength(2);
  });

  it("supersedes a stale reflection and stores the new one", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "fact", content: "用户喜欢猫" });
    await seedMemory(fixture, {
      id: "stale-reflection",
      content: "旧反思",
      kind: "summary",
      dedupeKey: `reflection:${USER_ID}:${CHARACTER_ID}`,
      updatedAt: new Date(NOW.getTime() - 25 * HOUR_MS),
    });
    const llm = new StubLlmProvider("最近关于你的三件事");

    const result = await reflect(createService(fixture, llm));

    expect(result).toEqual({ status: "reflected", summaryId: "generated-1" });
    expect(llm.requests).toHaveLength(1);
    expect(fixture.memory.items.find((memory) => memory.id === "stale-reflection")?.status).toBe(
      "superseded",
    );
    expect(fixture.memory.items.find((memory) => memory.id === "generated-1")).toMatchObject({
      content: "最近关于你的三件事",
      status: "active",
    });
  });

  it("rejects a character owned by another user", async () => {
    const fixture = createFixture();
    seedCharacter(fixture, "other-user");
    const llm = new StubLlmProvider("不应调用");

    await expect(reflect(createService(fixture, llm))).rejects.toThrow("反思角色不匹配");
    expect(llm.requests).toHaveLength(0);
  });

  it("rejects an unknown character", async () => {
    const fixture = createFixture();
    const service = createService(fixture, new StubLlmProvider("不应调用"));

    await expect(service.reflect({ userId: USER_ID, characterId: CHARACTER_ID })).rejects.toThrow(
      "反思角色不匹配",
    );
  });

  it("throws when the model returns empty text and stores no reflection", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "fact", content: "用户喜欢猫" });
    const llm = new StubLlmProvider("   \n");

    await expect(reflect(createService(fixture, llm))).rejects.toThrow("模型输出为空");
    expect(fixture.memory.items).toHaveLength(1);
  });
});
