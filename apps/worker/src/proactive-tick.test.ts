import type { CharacterCore } from "@secho/contracts";
import type {
  ConversationRepository,
  MemoryDraft,
  ProactivePreferences,
  ProactiveTrigger,
  Repositories,
  RelationshipState,
} from "@secho/core";
import {
  InMemoryRepositories,
  createFixedClock,
  createSequentialIds,
} from "../../../packages/core/src/testing/in-memory.ts";
import { describe, expect, it } from "vitest";
import { runProactiveTick } from "./proactive-tick.ts";
import type { ProactiveMessageGenerator, ProactiveTickDependencies } from "./proactive-tick.ts";

const NOW = new Date("2026-11-16T10:00:00.000Z");
const HOUR_MS = 3_600_000;

const core: CharacterCore = {
  description: "安静的图书管理员。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * HOUR_MS);
}

interface GenerateInput {
  ownerId: string;
  characterId: string;
  conversationId: string;
  trigger: ProactiveTrigger;
}

class StubProactiveMessages implements ProactiveMessageGenerator {
  readonly calls: GenerateInput[] = [];
  text = "晚上好呀，今天过得怎么样？";
  failuresRemaining = 0;
  private readonly repositories: InMemoryRepositories;
  private sequence = 0;

  constructor(repositories: InMemoryRepositories) {
    this.repositories = repositories;
  }

  async generate(input: GenerateInput): Promise<{ messageId: string; text: string }> {
    this.calls.push(input);
    if (this.failuresRemaining > 0) {
      this.failuresRemaining -= 1;
      throw new Error("模型调用超时");
    }
    this.sequence += 1;
    const messageId = `generated-${this.sequence}`;
    const conversation = await this.repositories.conversations.findById(input.conversationId);
    await this.repositories.messages.insert({
      id: messageId,
      conversationId: input.conversationId,
      parentId: conversation?.activeLeafMessageId ?? null,
      senderType: "character",
      senderId: input.characterId,
      content: this.text,
      promptSnapshotId: null,
      proactiveTriggerId: input.trigger.id,
      createdAt: NOW,
    });
    await this.repositories.conversations.setActiveLeaf(input.conversationId, messageId);
    return { messageId, text: this.text };
  }
}

interface PairSeed {
  ownerLabel?: string;
  lastUserHoursAgo?: number;
  lastAssistantHoursAgo?: number;
  memoryUpdatedHoursAgo?: number;
  preferences?: Partial<ProactivePreferences>;
  sentAt?: Date[];
  telegramChatId?: string;
  relationship?: Partial<RelationshipState>;
}

interface SeedPair {
  ownerId: string;
  characterId: string;
  conversationId: string;
}

async function createPair(
  repositories: InMemoryRepositories,
  ids: ReturnType<typeof createSequentialIds>,
  seed: PairSeed = {},
): Promise<SeedPair> {
  const ownerId = seed.ownerLabel ?? "owner-1";
  const character = await repositories.characters.createWithVersion({
    id: ids.next(),
    ownerId,
    name: "林晚",
    nickname: null,
    personaFrozen: false,
    versionId: ids.next(),
    core,
    profile: null,
    attributeWeights: {},
    sourceCard: {},
    loreEntries: [],
    createdAt: hoursAgo(240),
  });
  const conversation = await repositories.conversations.create({
    id: ids.next(),
    ownerId,
    characterId: character.id,
    characterVersionId: character.currentVersionId,
    mode: "companion",
    title: character.name,
    createdAt: hoursAgo(240),
  });
  const userMessageId = ids.next();
  await repositories.messages.insert({
    id: userMessageId,
    conversationId: conversation.id,
    parentId: null,
    senderType: "user",
    senderId: ownerId,
    content: "最近工作好忙。",
    promptSnapshotId: null,
    proactiveTriggerId: null,
    createdAt: hoursAgo(seed.lastUserHoursAgo ?? 72),
  });
  const replyMessageId = ids.next();
  await repositories.messages.insert({
    id: replyMessageId,
    conversationId: conversation.id,
    parentId: userMessageId,
    senderType: "character",
    senderId: character.id,
    content: "那你先忙，记得吃饭。",
    promptSnapshotId: null,
    proactiveTriggerId: null,
    createdAt: hoursAgo(seed.lastAssistantHoursAgo ?? 71),
  });
  await repositories.conversations.setActiveLeaf(conversation.id, replyMessageId);
  if (seed.memoryUpdatedHoursAgo !== undefined) {
    const memory: MemoryDraft = {
      id: ids.next(),
      userId: ownerId,
      characterId: character.id,
      conversationId: null,
      realm: "companion",
      scope: "character_user",
      kind: "episode",
      content: "用户提到最近在准备一场重要考试，压力有点大。",
      importance: 6,
      confidence: 0.8,
      sensitivity: "normal",
      sourceMessageIds: [userMessageId],
      extractorVersion: "test-v1",
      dedupeKey: `memory-${conversation.id}`,
      embedding: null,
      createdAt: hoursAgo(seed.memoryUpdatedHoursAgo),
      updatedAt: hoursAgo(seed.memoryUpdatedHoursAgo),
    };
    await repositories.memory.insert(memory);
  }
  await repositories.proactivePreferences.upsert({
    userId: ownerId,
    characterId: character.id,
    enabled: true,
    frequency: "normal",
    quietStart: "23:00",
    quietEnd: "08:00",
    timezone: "UTC",
    pausedUntil: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...seed.preferences,
  });
  for (const [index, sentAt] of (seed.sentAt ?? []).entries()) {
    await repositories.proactiveTriggers.insert({
      id: ids.next(),
      userId: ownerId,
      characterId: character.id,
      conversationId: conversation.id,
      kind: index % 2 === 0 ? "greeting" : "reconnect",
      reason: "历史主动消息",
      score: 0.6,
      status: "sent",
      messageId: null,
      createdAt: sentAt,
      decidedAt: sentAt,
      sentAt,
    });
  }
  if (seed.relationship !== undefined) {
    await repositories.relationships.upsert({
      userId: ownerId,
      characterId: character.id,
      familiarity: 0,
      trust: 0,
      affection: 0,
      tension: 0,
      stage: "stranger",
      intent: "friend",
      interactionCount: 0,
      lastInteractionAt: null,
      createdAt: hoursAgo(240),
      updatedAt: hoursAgo(240),
      ...seed.relationship,
    });
  }
  if (seed.telegramChatId !== undefined)
    repositories.telegram.links.push({
      id: ids.next(),
      userId: ownerId,
      chatId: seed.telegramChatId,
      username: null,
      status: "active",
      activeConversationId: null,
      linkedAt: NOW,
      revokedAt: null,
    });
  return { ownerId, characterId: character.id, conversationId: conversation.id };
}

function createDependencies(
  repositories: Repositories,
  generator: ProactiveMessageGenerator,
  maxPairs?: number,
): ProactiveTickDependencies {
  return {
    repositories,
    proactiveMessages: generator,
    clock: createFixedClock(NOW),
    ids: createSequentialIds("tick"),
    ...(maxPairs === undefined ? {} : { maxPairs }),
  };
}

function skippedTriggers(repositories: InMemoryRepositories): ProactiveTrigger[] {
  return repositories.proactiveTriggers.items.filter((item) => item.status === "skipped");
}

interface RatingSeed {
  kind: ProactiveTrigger["kind"];
  rating: "like" | "dislike";
  createdAt: Date;
}

async function seedRatings(
  repositories: InMemoryRepositories,
  ids: ReturnType<typeof createSequentialIds>,
  pair: SeedPair,
  seeds: readonly RatingSeed[],
): Promise<void> {
  for (const seed of seeds) {
    const triggerId = ids.next();
    await repositories.proactiveTriggers.insert({
      id: triggerId,
      userId: pair.ownerId,
      characterId: pair.characterId,
      conversationId: pair.conversationId,
      kind: seed.kind,
      reason: "历史主动消息",
      score: 0.6,
      status: "skipped",
      messageId: null,
      createdAt: seed.createdAt,
      decidedAt: seed.createdAt,
      sentAt: null,
    });
    await repositories.proactiveFeedback.insert({
      id: ids.next(),
      userId: pair.ownerId,
      characterId: pair.characterId,
      messageId: ids.next(),
      triggerId,
      rating: seed.rating,
      note: null,
      createdAt: seed.createdAt,
    });
  }
}

describe("runProactiveTick", () => {
  it("skips disabled preferences and records the rejection reason", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    await createPair(repositories, ids, {
      memoryUpdatedHoursAgo: 48,
      preferences: { enabled: false },
    });
    const messageCount = repositories.messages.items.length;

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 1, attempted: 0, sent: 0, skipped: 1, failed: 0 });
    expect(generator.calls).toHaveLength(0);
    expect(repositories.messages.items).toHaveLength(messageCount);
    const skipped = skippedTriggers(repositories);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({
      status: "skipped",
      kind: "memory_followup",
      score: 0,
      sentAt: null,
      messageId: null,
    });
    expect(skipped[0]?.reason).toContain("主动消息已关闭");
  });

  it("records paused and quiet-hour rejections for different pairs", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    await createPair(repositories, ids, {
      ownerLabel: "owner-paused",
      memoryUpdatedHoursAgo: 48,
      preferences: { pausedUntil: new Date(NOW.getTime() + HOUR_MS) },
    });
    await createPair(repositories, ids, {
      ownerLabel: "owner-quiet",
      memoryUpdatedHoursAgo: 48,
      preferences: { quietStart: "09:00", quietEnd: "11:00" },
    });

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 2, attempted: 0, sent: 0, skipped: 2, failed: 0 });
    const reasons = skippedTriggers(repositories).map((item) => item.reason);
    expect(reasons.some((reason) => reason.includes("暂停"))).toBe(true);
    expect(reasons.some((reason) => reason.includes("静默时段"))).toBe(true);
  });

  it("enforces the daily cap and the minimum gap between proactive messages", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    await createPair(repositories, ids, {
      ownerLabel: "owner-cap",
      memoryUpdatedHoursAgo: 48,
      preferences: { frequency: "low" },
      sentAt: [hoursAgo(1)],
    });
    await createPair(repositories, ids, {
      ownerLabel: "owner-gap",
      memoryUpdatedHoursAgo: 48,
      preferences: { frequency: "normal" },
      sentAt: [hoursAgo(1)],
    });

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 2, skipped: 2, sent: 0, failed: 0 });
    const reasons = skippedTriggers(repositories).map((item) => item.reason);
    expect(reasons.some((reason) => reason.includes("频率上限"))).toBe(true);
    expect(reasons.some((reason) => reason.includes("最小间隔"))).toBe(true);
  });

  it("generates a message, links it to the trigger and marks it sent with Web delivery", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    const pair = await createPair(repositories, ids, { memoryUpdatedHoursAgo: 48 });

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 1, attempted: 1, sent: 1, skipped: 0, failed: 0 });
    expect(generator.calls).toHaveLength(1);
    expect(generator.calls[0]?.trigger).toMatchObject({
      userId: pair.ownerId,
      characterId: pair.characterId,
      conversationId: pair.conversationId,
      kind: "memory_followup",
      status: "pending",
    });
    const triggers = repositories.proactiveTriggers.items.filter(
      (item) => item.status !== "skipped",
    );
    expect(triggers).toHaveLength(1);
    const sent = triggers[0];
    expect(sent).toMatchObject({ status: "sent", messageId: "generated-1", sentAt: NOW });
    expect(sent?.score).toBeGreaterThanOrEqual(0.5);
    expect(sent?.reason).toContain("记忆回访");
    const message = await repositories.messages.findById("generated-1");
    expect(message).toMatchObject({
      senderType: "character",
      senderId: pair.characterId,
      proactiveTriggerId: sent?.id,
      content: generator.text,
    });
    const conversation = await repositories.conversations.findById(pair.conversationId);
    expect(conversation?.activeLeafMessageId).toBe("generated-1");
    expect(repositories.telegramGateway.outbound).toHaveLength(0);
  });

  it("enqueues Telegram text segments in order when the user has an active link", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    generator.text = "第一段<secho:split>第二段";
    await createPair(repositories, ids, { memoryUpdatedHoursAgo: 48, telegramChatId: "900001" });

    await runProactiveTick(createDependencies(repositories, generator));

    const allOutbound = repositories.telegramGateway.outbound;
    const outbound = allOutbound.filter((item) => item.kind === "text");
    expect(allOutbound.filter((item) => item.kind === "typing")).toHaveLength(outbound.length);
    expect(outbound.map((item) => item.text)).toEqual(["第一段", "第二段"]);
    expect(outbound.every((item) => item.chatId === "900001" && item.kind === "text")).toBe(true);
    expect(outbound[0]!.nextAttemptAt.getTime()).toBeGreaterThan(NOW.getTime());
    expect(outbound[1]!.nextAttemptAt.getTime()).toBeGreaterThan(
      outbound[0]!.nextAttemptAt.getTime(),
    );
    expect(outbound[0]?.createdAt).toEqual(outbound[0]?.nextAttemptAt);
    expect(outbound[1]?.createdAt).toEqual(outbound[1]?.nextAttemptAt);
    expect(outbound.every((item) => item.status === "pending" && item.attempts === 0)).toBe(true);
  });

  it("marks generation failures as failed and keeps processing other pairs", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    generator.failuresRemaining = 1;
    await createPair(repositories, ids, { ownerLabel: "owner-a", memoryUpdatedHoursAgo: 48 });
    await createPair(repositories, ids, {
      ownerLabel: "owner-b",
      lastUserHoursAgo: 80,
      lastAssistantHoursAgo: 79,
      memoryUpdatedHoursAgo: 50,
    });

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 2, attempted: 2, sent: 1, skipped: 0, failed: 1 });
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]?.message).toContain("模型调用超时");
    const failed = repositories.proactiveTriggers.items.find((item) => item.status === "failed");
    expect(failed).toMatchObject({
      status: "failed",
      messageId: null,
      decidedAt: NOW,
      sentAt: null,
    });
    const sent = repositories.proactiveTriggers.items.find((item) => item.status === "sent");
    expect(sent?.messageId).not.toBeNull();
  });

  it("continues other pairs when one pair raises an unexpected error", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    const first = await createPair(repositories, ids, { memoryUpdatedHoursAgo: 47 });
    await createPair(repositories, ids, {
      ownerLabel: "owner-b",
      lastUserHoursAgo: 80,
      lastAssistantHoursAgo: 79,
      memoryUpdatedHoursAgo: 50,
    });
    const flakyConversations: ConversationRepository = {
      lock: (id) => repositories.conversations.lock(id),
      create: (input) => repositories.conversations.create(input),
      findById: async (id) => {
        if (id === first.conversationId) throw new Error("数据库连接中断");
        return repositories.conversations.findById(id);
      },
      listByOwnerWithPreview: (ownerId) =>
        repositories.conversations.listByOwnerWithPreview(ownerId),
      listRecentlyActive: (limit) => repositories.conversations.listRecentlyActive(limit),
      setActiveLeaf: (conversationId, messageId) =>
        repositories.conversations.setActiveLeaf(conversationId, messageId),
      setMemoryCursor: (conversationId, messageId) =>
        repositories.conversations.setMemoryCursor(conversationId, messageId),
    };
    const flakyRepositories: Repositories = { ...repositories, conversations: flakyConversations };

    const summary = await runProactiveTick(createDependencies(flakyRepositories, generator));

    expect(summary).toMatchObject({ pairs: 2, attempted: 1, sent: 1, skipped: 0, failed: 1 });
    expect(summary.errors[0]?.message).toContain("数据库连接中断");
    expect(generator.calls).toHaveLength(1);
  });

  it("does not write an audit row when no trigger candidate exists", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    await createPair(repositories, ids, {
      lastUserHoursAgo: 2,
      lastAssistantHoursAgo: 1,
      preferences: { timezone: "America/New_York" },
    });

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 1, attempted: 0, sent: 0, skipped: 1, failed: 0 });
    expect(repositories.proactiveTriggers.items).toHaveLength(0);
    expect(generator.calls).toHaveLength(0);
  });

  it("dedupes repeated skipped audits for the same kind within six hours", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    await createPair(repositories, ids, {
      memoryUpdatedHoursAgo: 48,
      preferences: { enabled: false },
    });
    const clock = createFixedClock(NOW);
    const deps: ProactiveTickDependencies = {
      repositories,
      proactiveMessages: generator,
      clock,
      ids: createSequentialIds("tick"),
    };

    await runProactiveTick(deps);
    await runProactiveTick(deps);
    expect(skippedTriggers(repositories)).toHaveLength(1);

    clock.advance(7 * HOUR_MS);
    await runProactiveTick(deps);
    expect(skippedTriggers(repositories)).toHaveLength(2);
  });

  it("downweights the liked kind by recent dislikes and explains the preference adjustment", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    const pair = await createPair(repositories, ids, {
      lastUserHoursAgo: 2,
      lastAssistantHoursAgo: 1,
      memoryUpdatedHoursAgo: 48,
      preferences: { timezone: "Asia/Shanghai" },
    });
    await seedRatings(repositories, ids, pair, [
      { kind: "memory_followup", rating: "dislike", createdAt: hoursAgo(9) },
      { kind: "greeting", rating: "dislike", createdAt: hoursAgo(8) },
      { kind: "greeting", rating: "dislike", createdAt: hoursAgo(7) },
    ]);

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 1, sent: 1, skipped: 0, failed: 0 });
    const sent = repositories.proactiveTriggers.items.find((item) => item.status === "sent");
    expect(sent).toMatchObject({ kind: "memory_followup", score: 0.525 });
    expect(sent?.reason).toContain("偏好调整");
  });

  it("skips a kind whose dislikes push the score below the threshold with a downweighting reason", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    const pair = await createPair(repositories, ids, {
      lastUserHoursAgo: 2,
      lastAssistantHoursAgo: 1,
      memoryUpdatedHoursAgo: 48,
      preferences: { timezone: "Asia/Shanghai" },
    });
    await seedRatings(repositories, ids, pair, [
      { kind: "memory_followup", rating: "dislike", createdAt: hoursAgo(9) },
      { kind: "memory_followup", rating: "dislike", createdAt: hoursAgo(8) },
    ]);

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 1, attempted: 0, sent: 0, skipped: 1, failed: 0 });
    expect(generator.calls).toHaveLength(0);
    const skipped = skippedTriggers(repositories).filter((item) =>
      item.reason.includes("近期同类主动消息反馈不佳，已降频"),
    );
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.kind).toBe("memory_followup");
    expect(skipped[0]?.createdAt).toEqual(NOW);
  });

  it("ignores likes and dislikes older than the 14 day feedback window", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    const pair = await createPair(repositories, ids, {
      lastUserHoursAgo: 2,
      lastAssistantHoursAgo: 1,
      memoryUpdatedHoursAgo: 48,
      preferences: { timezone: "Asia/Shanghai" },
    });
    const old = 15 * 24;
    await seedRatings(repositories, ids, pair, [
      { kind: "memory_followup", rating: "like", createdAt: hoursAgo(10) },
      { kind: "memory_followup", rating: "like", createdAt: hoursAgo(9) },
      { kind: "memory_followup", rating: "like", createdAt: hoursAgo(8) },
      { kind: "memory_followup", rating: "dislike", createdAt: hoursAgo(old) },
      { kind: "memory_followup", rating: "dislike", createdAt: hoursAgo(old + 1) },
    ]);

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary).toMatchObject({ pairs: 1, sent: 1, skipped: 0, failed: 0 });
    const sent = repositories.proactiveTriggers.items.find((item) => item.status === "sent");
    expect(sent?.score).toBe(0.675);
    expect(sent?.reason).not.toContain("偏好调整");
  });

  it("limits each tick to the configured number of pairs", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    await createPair(repositories, ids, { ownerLabel: "owner-a", memoryUpdatedHoursAgo: 40 });
    await createPair(repositories, ids, { ownerLabel: "owner-b", memoryUpdatedHoursAgo: 45 });
    await createPair(repositories, ids, { ownerLabel: "owner-c", memoryUpdatedHoursAgo: 50 });

    const summary = await runProactiveTick(createDependencies(repositories, generator, 1));

    expect(summary.pairs).toBe(1);
    expect(summary.sent + summary.skipped + summary.failed).toBe(1);
    expect(generator.calls).toHaveLength(1);
  });

  it("only inspects companion conversations when the character also has work chats", async () => {
    const repositories = new InMemoryRepositories();
    const ids = createSequentialIds();
    const generator = new StubProactiveMessages(repositories);
    const pair = await createPair(repositories, ids);
    const character = repositories.characters.characters.find(
      (item) => item.id === pair.characterId,
    );
    if (character === undefined) throw new Error("缺少角色");
    const workConversation = await repositories.conversations.create({
      id: ids.next(),
      ownerId: pair.ownerId,
      characterId: pair.characterId,
      characterVersionId: character.currentVersionId,
      mode: "work",
      title: "助手",
      createdAt: hoursAgo(1),
    });
    await repositories.messages.insert({
      id: ids.next(),
      conversationId: workConversation.id,
      parentId: null,
      senderType: "user",
      senderId: pair.ownerId,
      content: "帮我查一下限定周边。",
      promptSnapshotId: null,
      proactiveTriggerId: null,
      createdAt: hoursAgo(1),
    });

    const summary = await runProactiveTick(createDependencies(repositories, generator));

    expect(summary.pairs).toBe(1);
    expect(generator.calls[0]?.conversationId).toBe(pair.conversationId);
  });
});
