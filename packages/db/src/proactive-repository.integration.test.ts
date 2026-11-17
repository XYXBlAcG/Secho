import { randomUUID } from "node:crypto";
import type { CharacterCore } from "@secho/contracts";
import type { ProactiveFeedback, ProactiveTrigger } from "@secho/core";
import type { Repositories } from "@secho/core";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import { users } from "./schema/index.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const core: CharacterCore = {
  description: "安静的图书管理员。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

const baseTime = new Date("2026-11-16T08:00:00.000Z");

let db: Database;
let pool: Pool;
let repositories: Repositories;

beforeAll(() => {
  const handle = createDatabase(databaseUrl);
  db = handle.db;
  pool = handle.pool;
  repositories = createRepositories(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query("truncate users, outbox cascade");
});

function newId(): string {
  return randomUUID();
}

async function createUser(label: string): Promise<string> {
  const id = newId();
  await db.insert(users).values({ id, name: label, email: `${id}@example.com` });
  return id;
}

async function createFixture(): Promise<{
  ownerId: string;
  characterId: string;
  conversationId: string;
}> {
  const ownerId = await createUser("owner");
  const character = await repositories.characters.createWithVersion({
    id: newId(),
    ownerId,
    name: "林晚",
    nickname: null,
    personaFrozen: false,
    versionId: newId(),
    core,
    profile: null,
    attributeWeights: {},
    sourceCard: {},
    loreEntries: [],
    createdAt: baseTime,
  });
  const conversation = await repositories.conversations.create({
    id: newId(),
    ownerId,
    characterId: character.id,
    characterVersionId: character.currentVersionId,
    mode: "companion",
    title: character.name,
    createdAt: baseTime,
  });
  return { ownerId, characterId: character.id, conversationId: conversation.id };
}

describe("proactive preferences repository", () => {
  it("inserts, updates and finds preferences per user and character", async () => {
    const { ownerId, characterId } = await createFixture();
    await expect(repositories.proactivePreferences.find(ownerId, characterId)).resolves.toBeNull();
    const inserted = await repositories.proactivePreferences.upsert({
      userId: ownerId,
      characterId,
      enabled: true,
      frequency: "normal",
      quietStart: "23:00",
      quietEnd: "08:00",
      timezone: "UTC",
      pausedUntil: null,
      createdAt: baseTime,
      updatedAt: baseTime,
    });
    expect(inserted).toMatchObject({ frequency: "normal", enabled: true, timezone: "UTC" });
    const pausedUntil = new Date("2026-11-18T00:00:00.000Z");
    const updated = await repositories.proactivePreferences.upsert({
      ...inserted,
      enabled: false,
      frequency: "high",
      quietStart: "22:30",
      quietEnd: "07:30",
      timezone: "Asia/Shanghai",
      pausedUntil,
      updatedAt: new Date("2026-11-16T09:00:00.000Z"),
    });
    expect(updated).toMatchObject({
      enabled: false,
      frequency: "high",
      quietStart: "22:30",
      quietEnd: "07:30",
      timezone: "Asia/Shanghai",
      pausedUntil,
      createdAt: baseTime,
    });
    await expect(repositories.proactivePreferences.find(ownerId, characterId)).resolves.toEqual(
      updated,
    );
    await expect(
      repositories.proactivePreferences.find(await createUser("other"), characterId),
    ).resolves.toBeNull();
  });
});

function buildTrigger(input: {
  userId: string;
  characterId: string;
  conversationId: string;
  createdAt?: Date;
  kind?: ProactiveTrigger["kind"];
}): ProactiveTrigger {
  return {
    id: newId(),
    userId: input.userId,
    characterId: input.characterId,
    conversationId: input.conversationId,
    kind: input.kind ?? "greeting",
    reason: "早间问候（本地时间 9 点）",
    score: 0.875,
    status: "pending",
    messageId: null,
    createdAt: input.createdAt ?? baseTime,
    decidedAt: null,
    sentAt: null,
  };
}

describe("proactive trigger repository", () => {
  it("inserts, lists newest first and isolates tenants", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const older = buildTrigger({
      userId: ownerId,
      characterId,
      conversationId,
      createdAt: new Date("2026-11-16T08:00:00.000Z"),
    });
    const newer = buildTrigger({
      userId: ownerId,
      characterId,
      conversationId,
      kind: "memory_followup",
      createdAt: new Date("2026-11-16T09:00:00.000Z"),
    });
    await repositories.proactiveTriggers.insert(older);
    await repositories.proactiveTriggers.insert(newer);
    const stored = await repositories.proactiveTriggers.findById(older.id);
    expect(stored).toMatchObject({
      id: older.id,
      score: 0.875,
      status: "pending",
      messageId: null,
    });
    const list = await repositories.proactiveTriggers.listByCharacter(ownerId, characterId, 20);
    expect(list.map((item) => item.id)).toEqual([newer.id, older.id]);
    await expect(
      repositories.proactiveTriggers.listByCharacter(ownerId, characterId, 1),
    ).resolves.toMatchObject([{ id: newer.id }]);
    await expect(
      repositories.proactiveTriggers.listByCharacter(await createUser("other"), characterId, 20),
    ).resolves.toEqual([]);
  });

  it("marks sent and skipped statuses and links a message", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const trigger = buildTrigger({ userId: ownerId, characterId, conversationId });
    await repositories.proactiveTriggers.insert(trigger);
    const decidedAt = new Date("2026-11-16T09:30:00.000Z");
    const sent = await repositories.proactiveTriggers.markStatus(trigger.id, "sent", decidedAt);
    expect(sent).toMatchObject({ status: "sent", decidedAt, sentAt: decidedAt });
    const messageId = newId();
    await repositories.messages.insert({
      id: messageId,
      conversationId,
      parentId: null,
      senderType: "character",
      senderId: newId(),
      content: "晚上好，今天过得怎么样？",
      promptSnapshotId: null,
      proactiveTriggerId: trigger.id,
      createdAt: decidedAt,
    });
    const linked = await repositories.proactiveTriggers.updateMessageId(trigger.id, messageId);
    expect(linked?.messageId).toBe(messageId);
    const message = await repositories.messages.findById(messageId);
    expect(message?.proactiveTriggerId).toBe(trigger.id);
    const branch = await repositories.messages.listPathTo(messageId);
    expect(branch[0]?.proactiveTriggerId).toBe(trigger.id);
    const skippedAt = new Date("2026-11-16T10:00:00.000Z");
    const skipped = await repositories.proactiveTriggers.markStatus(
      trigger.id,
      "skipped",
      skippedAt,
    );
    expect(skipped).toMatchObject({ status: "skipped", decidedAt: skippedAt, sentAt: decidedAt });
  });

  it("counts sent triggers in a window and reports the latest sent time", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const firstSentAt = new Date("2026-11-16T01:00:00.000Z");
    const secondSentAt = new Date("2026-11-16T05:00:00.000Z");
    const first = buildTrigger({ userId: ownerId, characterId, conversationId });
    const second = buildTrigger({
      userId: ownerId,
      characterId,
      conversationId,
      kind: "reconnect",
    });
    const pending = buildTrigger({ userId: ownerId, characterId, conversationId });
    const skipped = buildTrigger({ userId: ownerId, characterId, conversationId });
    await repositories.proactiveTriggers.insert(first);
    await repositories.proactiveTriggers.insert(second);
    await repositories.proactiveTriggers.insert(pending);
    await repositories.proactiveTriggers.insert(skipped);
    await repositories.proactiveTriggers.markStatus(first.id, "sent", firstSentAt);
    await repositories.proactiveTriggers.markStatus(second.id, "sent", secondSentAt);
    await repositories.proactiveTriggers.markStatus(skipped.id, "skipped", secondSentAt);

    await expect(
      repositories.proactiveTriggers.countSentSince(
        ownerId,
        characterId,
        new Date("2026-11-16T00:00:00.000Z"),
      ),
    ).resolves.toBe(2);
    await expect(
      repositories.proactiveTriggers.countSentSince(
        ownerId,
        characterId,
        new Date("2026-11-16T02:00:00.000Z"),
      ),
    ).resolves.toBe(1);
    await expect(
      repositories.proactiveTriggers.countSentSince(
        ownerId,
        characterId,
        new Date("2026-11-16T06:00:00.000Z"),
      ),
    ).resolves.toBe(0);
    await expect(repositories.proactiveTriggers.lastSentAt(ownerId, characterId)).resolves.toEqual(
      secondSentAt,
    );
    const otherUserId = await createUser("other");
    await expect(
      repositories.proactiveTriggers.countSentSince(
        otherUserId,
        characterId,
        new Date("2026-11-16T00:00:00.000Z"),
      ),
    ).resolves.toBe(0);
    await expect(repositories.proactiveTriggers.lastSentAt(otherUserId, characterId)).resolves.toBe(
      null,
    );
  });

  it("detaches the message reference when the message is deleted and cascades with the conversation", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const messageId = newId();
    const trigger = buildTrigger({ userId: ownerId, characterId, conversationId });
    await repositories.proactiveTriggers.insert(trigger);
    await repositories.messages.insert({
      id: messageId,
      conversationId,
      parentId: null,
      senderType: "character",
      senderId: newId(),
      content: "在吗？",
      promptSnapshotId: null,
      proactiveTriggerId: trigger.id,
      createdAt: baseTime,
    });
    await repositories.proactiveTriggers.updateMessageId(trigger.id, messageId);
    await pool.query("delete from messages where id = $1", [messageId]);
    await expect(repositories.proactiveTriggers.findById(trigger.id)).resolves.toMatchObject({
      messageId: null,
    });
    await pool.query("delete from conversations where id = $1", [conversationId]);
    await expect(repositories.proactiveTriggers.findById(trigger.id)).resolves.toBeNull();
  });
});

function buildFeedback(input: {
  userId: string;
  characterId: string;
  messageId: string;
  triggerId: string | null;
  rating?: ProactiveFeedback["rating"];
  createdAt?: Date;
}): ProactiveFeedback {
  return {
    id: newId(),
    userId: input.userId,
    characterId: input.characterId,
    messageId: input.messageId,
    triggerId: input.triggerId,
    rating: input.rating ?? "like",
    note: "正好想聊",
    createdAt: input.createdAt ?? baseTime,
  };
}

async function insertProactiveMessage(
  conversationId: string,
  proactiveTriggerId: string,
): Promise<string> {
  const id = newId();
  await repositories.messages.insert({
    id,
    conversationId,
    parentId: null,
    senderType: "character",
    senderId: newId(),
    content: "晚上好。",
    promptSnapshotId: null,
    proactiveTriggerId,
    createdAt: baseTime,
  });
  return id;
}

describe("proactive feedback repository", () => {
  it("inserts feedback and finds it by message", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const trigger = buildTrigger({ userId: ownerId, characterId, conversationId });
    await repositories.proactiveTriggers.insert(trigger);
    const messageId = await insertProactiveMessage(conversationId, trigger.id);
    const feedback = buildFeedback({
      userId: ownerId,
      characterId,
      messageId,
      triggerId: trigger.id,
    });
    await expect(repositories.proactiveFeedback.insert(feedback)).resolves.toEqual(feedback);
    await expect(repositories.proactiveFeedback.findByMessage(ownerId, messageId)).resolves.toEqual(
      feedback,
    );
    await expect(
      repositories.proactiveFeedback.findByMessage(await createUser("other"), messageId),
    ).resolves.toBeNull();
  });

  it("lists feedback by trigger and clears the trigger reference when it is deleted", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const trigger = buildTrigger({ userId: ownerId, characterId, conversationId });
    await repositories.proactiveTriggers.insert(trigger);
    const firstMessage = await insertProactiveMessage(conversationId, trigger.id);
    const secondMessage = await insertProactiveMessage(conversationId, trigger.id);
    await repositories.proactiveFeedback.insert(
      buildFeedback({
        userId: ownerId,
        characterId,
        messageId: firstMessage,
        triggerId: trigger.id,
      }),
    );
    await repositories.proactiveFeedback.insert(
      buildFeedback({
        userId: ownerId,
        characterId,
        messageId: secondMessage,
        triggerId: trigger.id,
        rating: "dislike",
      }),
    );
    const list = await repositories.proactiveFeedback.listByTrigger(trigger.id);
    expect(list.map((item) => item.messageId).sort()).toEqual([firstMessage, secondMessage].sort());
    await pool.query("delete from proactive_triggers where id = $1", [trigger.id]);
    const detached = await repositories.proactiveFeedback.findByMessage(ownerId, firstMessage);
    expect(detached?.triggerId).toBeNull();
    await pool.query("delete from messages where id = $1", [secondMessage]);
    await expect(
      repositories.proactiveFeedback.findByMessage(ownerId, secondMessage),
    ).resolves.toBeNull();
  });

  it("lists recent ratings with joined trigger kinds newest first and filters by time", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const seeds: Array<{
      kind: ProactiveTrigger["kind"];
      rating: ProactiveFeedback["rating"];
      createdAt: Date;
    }> = [
      { kind: "greeting", rating: "like", createdAt: new Date("2026-11-15T08:00:00.000Z") },
      { kind: "reconnect", rating: "dislike", createdAt: new Date("2026-11-16T09:00:00.000Z") },
      {
        kind: "memory_followup",
        rating: "dislike",
        createdAt: new Date("2026-11-16T10:00:00.000Z"),
      },
    ];
    for (const seed of seeds) {
      const trigger = buildTrigger({
        userId: ownerId,
        characterId,
        conversationId,
        kind: seed.kind,
        createdAt: seed.createdAt,
      });
      await repositories.proactiveTriggers.insert(trigger);
      const messageId = await insertProactiveMessage(conversationId, trigger.id);
      await repositories.proactiveFeedback.insert(
        buildFeedback({
          userId: ownerId,
          characterId,
          messageId,
          triggerId: trigger.id,
          rating: seed.rating,
          createdAt: seed.createdAt,
        }),
      );
    }
    const ratings = await repositories.proactiveFeedback.listRecentRatings(
      ownerId,
      characterId,
      new Date("2026-11-15T00:00:00.000Z"),
    );
    expect(ratings).toEqual([
      {
        kind: "memory_followup",
        rating: "dislike",
        createdAt: new Date("2026-11-16T10:00:00.000Z"),
      },
      {
        kind: "reconnect",
        rating: "dislike",
        createdAt: new Date("2026-11-16T09:00:00.000Z"),
      },
      { kind: "greeting", rating: "like", createdAt: new Date("2026-11-15T08:00:00.000Z") },
    ]);
    const recent = await repositories.proactiveFeedback.listRecentRatings(
      ownerId,
      characterId,
      new Date("2026-11-16T00:00:00.000Z"),
    );
    expect(recent.map((item) => item.kind)).toEqual(["memory_followup", "reconnect"]);
  });

  it("isolates recent ratings by tenant and skips feedback without a trigger", async () => {
    const { ownerId, characterId, conversationId } = await createFixture();
    const trigger = buildTrigger({ userId: ownerId, characterId, conversationId });
    await repositories.proactiveTriggers.insert(trigger);
    const ratedMessage = await insertProactiveMessage(conversationId, trigger.id);
    await repositories.proactiveFeedback.insert(
      buildFeedback({
        userId: ownerId,
        characterId,
        messageId: ratedMessage,
        triggerId: trigger.id,
        rating: "dislike",
      }),
    );
    const otherUserId = await createUser("other");
    const otherUserTrigger = buildTrigger({
      userId: otherUserId,
      characterId,
      conversationId,
      kind: "reconnect",
    });
    await repositories.proactiveTriggers.insert(otherUserTrigger);
    await repositories.proactiveFeedback.insert(
      buildFeedback({
        userId: otherUserId,
        characterId,
        messageId: await insertProactiveMessage(conversationId, otherUserTrigger.id),
        triggerId: otherUserTrigger.id,
        rating: "dislike",
      }),
    );
    const otherCharacter = await repositories.characters.createWithVersion({
      id: newId(),
      ownerId,
      name: "另一个角色",
      nickname: null,
      personaFrozen: false,
      versionId: newId(),
      core,
      profile: null,
      attributeWeights: {},
      sourceCard: {},
      loreEntries: [],
      createdAt: baseTime,
    });
    const otherConversation = await repositories.conversations.create({
      id: newId(),
      ownerId,
      characterId: otherCharacter.id,
      characterVersionId: otherCharacter.currentVersionId,
      mode: "companion",
      title: otherCharacter.name,
      createdAt: baseTime,
    });
    const otherCharacterTrigger = buildTrigger({
      userId: ownerId,
      characterId: otherCharacter.id,
      conversationId: otherConversation.id,
      kind: "memory_followup",
    });
    await repositories.proactiveTriggers.insert(otherCharacterTrigger);
    await repositories.proactiveFeedback.insert(
      buildFeedback({
        userId: ownerId,
        characterId: otherCharacter.id,
        messageId: await insertProactiveMessage(otherConversation.id, otherCharacterTrigger.id),
        triggerId: otherCharacterTrigger.id,
        rating: "dislike",
      }),
    );
    const detachedMessage = await insertProactiveMessage(conversationId, trigger.id);
    await repositories.proactiveFeedback.insert(
      buildFeedback({
        userId: ownerId,
        characterId,
        messageId: detachedMessage,
        triggerId: null,
        rating: "dislike",
      }),
    );
    const ratings = await repositories.proactiveFeedback.listRecentRatings(
      ownerId,
      characterId,
      new Date("2026-11-16T00:00:00.000Z"),
    );
    expect(ratings).toHaveLength(1);
    expect(ratings[0]).toMatchObject({ kind: "greeting", rating: "dislike" });
  });
});
