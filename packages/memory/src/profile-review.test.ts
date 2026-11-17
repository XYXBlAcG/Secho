import { describe, expect, it } from "vitest";
import type { Memory } from "@secho/core";
import { ProfileReviewService } from "./profile-review.ts";
import {
  InMemoryCharacterRepository,
  InMemoryMemoryRepository,
  InMemoryProfileReviewRepository,
  StubLlmProvider,
  createCharacterRecord,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const USER_ID = "user-1";
const CHARACTER_ID = "character-1";
const NOW = new Date("2026-02-15T00:00:00.000Z");

interface Fixture {
  characters: InMemoryCharacterRepository;
  memory: InMemoryMemoryRepository;
  profileReviews: InMemoryProfileReviewRepository;
}

function createFixture(): Fixture {
  return {
    characters: new InMemoryCharacterRepository(),
    memory: new InMemoryMemoryRepository(),
    profileReviews: new InMemoryProfileReviewRepository(),
  };
}

function createService(fixture: Fixture, llm: StubLlmProvider): ProfileReviewService {
  return new ProfileReviewService({
    characters: fixture.characters,
    memory: fixture.memory,
    profileReviews: fixture.profileReviews,
    llmResolver: { resolve: async () => ({ provider: llm, model: "profile-model" }) },
    ids: createSequentialIds("generated"),
    clock: createFixedClock(NOW),
  });
}

function seedCharacter(fixture: Fixture, ownerId = USER_ID): void {
  fixture.characters.insert(createCharacterRecord(CHARACTER_ID, ownerId, NOW));
}

async function seedMemory(
  fixture: Fixture,
  input: { id: string; content: string; importance?: number; kind?: Memory["kind"] },
): Promise<Memory> {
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
    sourceMessageIds: [],
    extractorVersion: "m2-consolidate-v1",
    dedupeKey: `memory:${input.id}`,
    embedding: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function generate(service: ProfileReviewService) {
  return service.generateWeekly({ userId: USER_ID, characterId: CHARACTER_ID });
}

describe("ProfileReviewService.generateWeekly", () => {
  it("skips when there are no memories", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    const llm = new StubLlmProvider("不应调用");

    const result = await generate(createService(fixture, llm));

    expect(result).toEqual({ status: "skipped" });
    expect(llm.requests).toHaveLength(0);
    expect(fixture.profileReviews.items).toHaveLength(0);
  });

  it("skips without calling the model when a pending review already exists", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "memory-1", content: "用户喜欢猫" });
    await fixture.profileReviews.insert({
      id: "pending-review",
      userId: USER_ID,
      characterId: CHARACTER_ID,
      content: "待审阅",
      memoryIds: [],
      sensitivity: "normal",
      status: "pending",
      createdAt: NOW,
      reviewedAt: null,
      invalidatedAt: null,
    });
    const llm = new StubLlmProvider("不应调用");

    const result = await generate(createService(fixture, llm));

    expect(result).toEqual({ status: "skipped" });
    expect(llm.requests).toHaveLength(0);
    expect(fixture.profileReviews.items).toHaveLength(1);
  });

  it("generates a pending review from the top 30 memories and ignores dismissed reviews", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    for (let index = 1; index <= 30; index += 1)
      await seedMemory(fixture, { id: `memory-${index}`, content: `记忆${index}`, importance: 8 });
    for (let index = 1; index <= 2; index += 1)
      await seedMemory(fixture, { id: `low-${index}`, content: `低重要性${index}`, importance: 1 });
    await fixture.profileReviews.insert({
      id: "dismissed-review",
      userId: USER_ID,
      characterId: CHARACTER_ID,
      content: "已忽略",
      memoryIds: [],
      sensitivity: "normal",
      status: "dismissed",
      createdAt: NOW,
      reviewedAt: NOW,
      invalidatedAt: null,
    });
    const llm = new StubLlmProvider(`\`\`\`markdown\n${"你".repeat(260)}\n\`\`\``);

    const result = await generate(createService(fixture, llm));

    expect(result).toEqual({ status: "generated", reviewId: "generated-1" });
    expect(llm.requests).toHaveLength(1);
    const request = llm.requests[0];
    expect(request?.temperature).toBe(0.2);
    expect(request?.system).toContain("记住的你");
    expect(request?.system).toContain("200");
    const prompt = request?.messages[0]?.content ?? "";
    expect(prompt).toContain("记忆30");
    expect(prompt).not.toContain("低重要性1");
    expect(fixture.profileReviews.items).toHaveLength(2);
    expect(fixture.profileReviews.items.find((review) => review.id === "generated-1")).toEqual({
      id: "generated-1",
      userId: USER_ID,
      characterId: CHARACTER_ID,
      content: "你".repeat(200),
      memoryIds: Array.from({ length: 30 }, (_, index) => `memory-${index + 1}`),
      sensitivity: "normal",
      status: "pending",
      createdAt: NOW,
      reviewedAt: null,
      invalidatedAt: null,
    });
  });

  it("rejects a character owned by another user", async () => {
    const fixture = createFixture();
    seedCharacter(fixture, "other-user");
    const llm = new StubLlmProvider("不应调用");

    await expect(generate(createService(fixture, llm))).rejects.toThrow("画像审阅角色不匹配");
    expect(llm.requests).toHaveLength(0);
  });

  it("rejects an unknown character", async () => {
    const fixture = createFixture();
    const service = createService(fixture, new StubLlmProvider("不应调用"));

    await expect(
      service.generateWeekly({ userId: USER_ID, characterId: CHARACTER_ID }),
    ).rejects.toThrow("画像审阅角色不匹配");
  });

  it("throws when the model returns empty text and stores no review", async () => {
    const fixture = createFixture();
    seedCharacter(fixture);
    await seedMemory(fixture, { id: "memory-1", content: "用户喜欢猫" });
    const llm = new StubLlmProvider("\n\n");

    await expect(generate(createService(fixture, llm))).rejects.toThrow("模型输出为空");
    expect(fixture.profileReviews.items).toHaveLength(0);
  });
});
