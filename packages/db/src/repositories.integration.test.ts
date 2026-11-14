import { randomUUID } from "node:crypto";
import { compilePrompt } from "@secho/contracts";
import type { CharacterCore, PromptPlan } from "@secho/contracts";
import type {
  CharacterRecord,
  Conversation,
  CreateCharacterRecord,
  Message,
  MessageSenderType,
  PromptSnapshot,
  Repositories,
  UnitOfWork,
  UsageEvent,
} from "@secho/core";
import { eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import {
  characterVersions,
  characters,
  conversations,
  usageEvents,
  users,
} from "./schema/index.ts";
import { createUnitOfWork } from "./unit-of-work.ts";

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("集成测试需要 TEST_DATABASE_URL 指向真实 Postgres");

const core: CharacterCore = {
  description: "安静的女仆，记得用户说过的话。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

const baseTime = new Date("2026-11-01T00:00:00.000Z");

let db: Database;
let pool: Pool;
let repositories: Repositories;
let unitOfWork: UnitOfWork;

beforeAll(() => {
  const handle = createDatabase(databaseUrl);
  db = handle.db;
  pool = handle.pool;
  repositories = createRepositories(db);
  unitOfWork = createUnitOfWork(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query("truncate users cascade");
});

function newId(): string {
  return randomUUID();
}

async function createUser(label: string): Promise<string> {
  const id = newId();
  await db.insert(users).values({ id, name: label, email: `${id}@example.com` });
  return id;
}

async function createCharacter(
  ownerId: string,
  createdAt: Date = baseTime,
): Promise<CharacterRecord> {
  return repositories.characters.createWithVersion({
    id: newId(),
    ownerId,
    name: "小满",
    nickname: null,
    versionId: newId(),
    core,
    attributeWeights: {},
    sourceCard: {},
    loreEntries: [],
    createdAt,
  });
}

async function createConversation(
  ownerId: string,
  character: CharacterRecord,
  createdAt: Date = baseTime,
): Promise<Conversation> {
  return repositories.conversations.create({
    id: newId(),
    ownerId,
    characterId: character.id,
    characterVersionId: character.currentVersionId,
    mode: "companion",
    title: character.name,
    createdAt,
  });
}

function buildMessage(input: {
  conversationId: string;
  parentId: string | null;
  senderType: MessageSenderType;
  senderId: string;
  content: string;
  createdAt: Date;
  promptSnapshotId?: string | null;
}): Message {
  return {
    id: newId(),
    conversationId: input.conversationId,
    parentId: input.parentId,
    senderType: input.senderType,
    senderId: input.senderId,
    content: input.content,
    promptSnapshotId: input.promptSnapshotId ?? null,
    createdAt: input.createdAt,
  };
}

describe("character repository", () => {
  it("creates the character with its first version atomically and reads it back", async () => {
    const ownerId = await createUser("owner");
    const characterId = newId();
    const versionId = newId();
    const createdAt = new Date("2026-11-01T08:00:00.000Z");
    const input: CreateCharacterRecord = {
      id: characterId,
      ownerId,
      name: "小满",
      nickname: "满满",
      versionId,
      core,
      attributeWeights: {},
      sourceCard: {},
      loreEntries: [],
      createdAt,
    };
    const expected: CharacterRecord = {
      id: characterId,
      ownerId,
      name: "小满",
      nickname: "满满",
      visibility: "private",
      currentVersionId: versionId,
      currentVersion: {
        id: versionId,
        characterId,
        version: 1,
        core,
        attributeWeights: {},
        sourceCard: {},
        createdAt,
      },
      createdAt,
    };

    const record = await repositories.characters.createWithVersion(input);

    expect(record).toEqual(expected);
    await expect(repositories.characters.findById(characterId)).resolves.toEqual(expected);
    await expect(repositories.characters.findVersion(versionId)).resolves.toEqual(
      expected.currentVersion,
    );
    const versionRows = await db.select().from(characterVersions);
    expect(versionRows).toHaveLength(1);
    expect(versionRows[0]?.createdBy).toBe(ownerId);
    expect(versionRows[0]?.sourceCard).toEqual({});
  });

  it("rolls back the character row when the first version insert fails", async () => {
    const ownerId = await createUser("owner");
    const existing = await createCharacter(ownerId);
    const characterId = newId();

    const attempt = repositories.characters.createWithVersion({
      id: characterId,
      ownerId,
      name: "冲突角色",
      nickname: null,
      versionId: existing.currentVersionId,
      core,
      attributeWeights: {},
      sourceCard: {},
      loreEntries: [],
      createdAt: baseTime,
    });

    await expect(attempt).rejects.toThrow();
    await expect(
      db.select().from(characters).where(eq(characters.id, characterId)),
    ).resolves.toEqual([]);
  });

  it("lists only the characters owned by the requested tenant", async () => {
    const ownerA = await createUser("owner-a");
    const ownerB = await createUser("owner-b");
    const first = await createCharacter(ownerA, new Date("2026-11-01T00:00:00.000Z"));
    const second = await createCharacter(ownerA, new Date("2026-11-02T00:00:00.000Z"));
    const other = await createCharacter(ownerB, new Date("2026-11-03T00:00:00.000Z"));

    await expect(repositories.characters.listByOwner(ownerA)).resolves.toEqual([first, second]);
    await expect(repositories.characters.listByOwner(ownerB)).resolves.toEqual([other]);
  });
});

describe("conversation repository", () => {
  it("creates a conversation and moves the active leaf with a fresh updatedAt", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const createdAt = new Date("2026-11-02T08:00:00.000Z");
    const conversation = await repositories.conversations.create({
      id: newId(),
      ownerId,
      characterId: character.id,
      characterVersionId: character.currentVersionId,
      mode: "stage",
      title: "舞台",
      createdAt,
    });

    expect(conversation).toEqual({
      id: conversation.id,
      ownerId,
      characterId: character.id,
      characterVersionId: character.currentVersionId,
      mode: "stage",
      title: "舞台",
      activeLeafMessageId: null,
      createdAt,
    });
    await expect(repositories.conversations.findById(conversation.id)).resolves.toEqual(
      conversation,
    );

    const message = buildMessage({
      conversationId: conversation.id,
      parentId: null,
      senderType: "user",
      senderId: ownerId,
      content: "你好",
      createdAt: new Date("2026-11-02T08:01:00.000Z"),
    });
    await repositories.messages.insert(message);
    await repositories.conversations.setActiveLeaf(conversation.id, message.id);

    const updated = await repositories.conversations.findById(conversation.id);
    expect(updated?.activeLeafMessageId).toBe(message.id);
    expect(updated?.createdAt).toEqual(createdAt);
    const row = (
      await db.select().from(conversations).where(eq(conversations.id, conversation.id))
    )[0];
    expect(row?.updatedAt.getTime()).toBeGreaterThan(createdAt.getTime());
  });

  it("lists conversations newest first and isolates them per owner", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const older = await createConversation(
      ownerId,
      character,
      new Date("2026-11-02T00:00:00.000Z"),
    );
    const newer = await createConversation(
      ownerId,
      character,
      new Date("2026-11-03T00:00:00.000Z"),
    );
    const otherOwner = await createUser("other");
    const otherCharacter = await createCharacter(otherOwner);
    const otherConversation = await createConversation(
      otherOwner,
      otherCharacter,
      new Date("2026-11-04T00:00:00.000Z"),
    );

    await expect(repositories.conversations.listByOwner(ownerId)).resolves.toEqual([newer, older]);
    await expect(repositories.conversations.listByOwner(otherOwner)).resolves.toEqual([
      otherConversation,
    ]);
  });
});

describe("message repository", () => {
  it("returns the ancestor chain of a branch leaf in createdAt order", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const root = buildMessage({
      conversationId: conversation.id,
      parentId: null,
      senderType: "user",
      senderId: ownerId,
      content: "第一句",
      createdAt: new Date("2026-11-02T00:00:00.000Z"),
    });
    const left = buildMessage({
      conversationId: conversation.id,
      parentId: root.id,
      senderType: "character",
      senderId: character.id,
      content: "左分支",
      createdAt: new Date("2026-11-02T00:01:00.000Z"),
    });
    const right = buildMessage({
      conversationId: conversation.id,
      parentId: root.id,
      senderType: "character",
      senderId: character.id,
      content: "右分支",
      createdAt: new Date("2026-11-02T00:02:00.000Z"),
    });
    await repositories.messages.insert(root);
    await repositories.messages.insert(left);
    await repositories.messages.insert(right);

    await expect(repositories.messages.listPathTo(root.id)).resolves.toEqual([root]);
    await expect(repositories.messages.listPathTo(left.id)).resolves.toEqual([root, left]);
    await expect(repositories.messages.listPathTo(right.id)).resolves.toEqual([root, right]);
    await expect(repositories.messages.listPathTo(null)).resolves.toEqual([]);
    await expect(repositories.messages.findById(right.id)).resolves.toEqual(right);
  });

  it("rejects messages whose conversation does not exist", async () => {
    const ownerId = await createUser("owner");
    const message = buildMessage({
      conversationId: newId(),
      parentId: null,
      senderType: "user",
      senderId: ownerId,
      content: "孤儿消息",
      createdAt: baseTime,
    });

    let error: unknown;
    try {
      await repositories.messages.insert(message);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect((error as { cause?: { code?: string } }).cause?.code).toBe("23503");
    await expect(repositories.messages.findById(message.id)).resolves.toBeNull();
  });
});

describe("prompt snapshot repository", () => {
  it("round trips the plan and token counts through jsonb", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const plan: PromptPlan = compilePrompt(
      [
        {
          id: "system",
          priority: 100,
          minTokens: 8,
          maxTokens: 64,
          trim: "drop",
          content: "你是小满",
        },
      ],
      { model: "fake-model", contextWindow: 8192, reservedOutput: 512 },
    );
    const snapshot: PromptSnapshot = {
      id: newId(),
      conversationId: conversation.id,
      messageId: null,
      model: "fake-model",
      templateVersion: "chat-v1",
      plan,
      attributePlan: null,
      tokenCounts: { prompt: plan.totalTokens, contextWindow: 8192, reservedOutput: 512 },
      hash: plan.hash,
      createdAt: new Date("2026-11-02T00:03:00.000Z"),
    };

    await repositories.snapshots.insert(snapshot);

    await expect(repositories.snapshots.findById(snapshot.id)).resolves.toEqual(snapshot);
  });
});

describe("usage repository", () => {
  it("appends usage events", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const event: UsageEvent = {
      id: newId(),
      userId: ownerId,
      conversationId: conversation.id,
      kind: "chat",
      model: "fake-model",
      inputTokens: 12,
      outputTokens: 4,
      latencyMs: 80,
      createdAt: new Date("2026-11-02T00:04:00.000Z"),
    };

    await repositories.usage.insert(event);

    const rows = await db.select().from(usageEvents);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: event.id,
      userId: ownerId,
      conversationId: conversation.id,
      kind: "chat",
      model: "fake-model",
      inputTokens: 12,
      outputTokens: 4,
      latencyMs: 80,
    });
    expect(rows[0]?.createdAt).toEqual(event.createdAt);
  });
});

describe("unit of work", () => {
  it("rolls back every write when the work throws", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const message = buildMessage({
      conversationId: conversation.id,
      parentId: null,
      senderType: "user",
      senderId: ownerId,
      content: "回滚消息",
      createdAt: new Date("2026-11-02T00:05:00.000Z"),
    });
    const event: UsageEvent = {
      id: newId(),
      userId: ownerId,
      conversationId: conversation.id,
      kind: "chat",
      model: "fake-model",
      inputTokens: 1,
      outputTokens: 1,
      latencyMs: 1,
      createdAt: new Date("2026-11-02T00:05:00.000Z"),
    };

    const work = unitOfWork.run(async (tx) => {
      await tx.messages.insert(message);
      await tx.conversations.setActiveLeaf(conversation.id, message.id);
      await tx.usage.insert(event);
      throw new Error("boom");
    });

    await expect(work).rejects.toThrow("boom");
    await expect(repositories.messages.findById(message.id)).resolves.toBeNull();
    await expect(repositories.conversations.findById(conversation.id)).resolves.toEqual(
      conversation,
    );
    await expect(db.select().from(usageEvents)).resolves.toEqual([]);
  });

  it("commits every write when the work succeeds", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const message = buildMessage({
      conversationId: conversation.id,
      parentId: null,
      senderType: "user",
      senderId: ownerId,
      content: "提交消息",
      createdAt: new Date("2026-11-02T00:06:00.000Z"),
    });

    const result = await unitOfWork.run(async (tx) => {
      await tx.messages.insert(message);
      await tx.conversations.setActiveLeaf(conversation.id, message.id);
      return message.id;
    });

    expect(result).toBe(message.id);
    await expect(repositories.messages.findById(message.id)).resolves.toEqual(message);
    const updated = await repositories.conversations.findById(conversation.id);
    expect(updated?.activeLeafMessageId).toBe(message.id);
  });
});

describe("lore repository", () => {
  it("stores lore entries with the first version and lists them by insertion order", async () => {
    const ownerId = await createUser("lore-owner");
    const characterId = newId();
    const versionId = newId();
    await repositories.characters.createWithVersion({
      id: characterId,
      ownerId,
      name: "有世界书的角色",
      nickname: null,
      versionId,
      core,
      attributeWeights: {},
      sourceCard: {},
      loreEntries: [
        {
          id: newId(),
          keys: ["书店", "打烊"],
          secondaryKeys: [],
          content: "书店在旧城区，晚上十点打烊。",
          enabled: true,
          constant: false,
          selective: false,
          insertionOrder: 5,
          position: "before_char",
          caseSensitive: false,
          name: "书店",
        },
        {
          id: newId(),
          keys: [],
          secondaryKeys: [],
          content: "常驻设定：旧城区在下雨。",
          enabled: true,
          constant: true,
          selective: false,
          insertionOrder: 1,
          position: "after_char",
          caseSensitive: true,
          name: "常驻",
        },
      ],
      createdAt: baseTime,
    });

    const entries = await repositories.lore.listByCharacterVersion(versionId);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ name: "常驻", constant: true, insertionOrder: 1 });
    expect(entries[1]).toMatchObject({
      name: "书店",
      keys: ["书店", "打烊"],
      content: "书店在旧城区，晚上十点打烊。",
      insertionOrder: 5,
    });
  });
});

describe("message branches", () => {
  it("lists sibling messages ordered by creation time", async () => {
    const ownerId = await createUser("branch-owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const userMessage = buildMessage({
      conversationId: conversation.id,
      parentId: null,
      senderType: "user",
      senderId: ownerId,
      content: "用户消息",
      createdAt: baseTime,
    });
    await repositories.messages.insert(userMessage);
    const first = buildMessage({
      conversationId: conversation.id,
      parentId: userMessage.id,
      senderType: "character",
      senderId: character.id,
      content: "第一版",
      createdAt: new Date(baseTime.getTime() + 1000),
    });
    const second = buildMessage({
      conversationId: conversation.id,
      parentId: userMessage.id,
      senderType: "character",
      senderId: character.id,
      content: "第二版",
      createdAt: new Date(baseTime.getTime() + 2000),
    });
    await repositories.messages.insert(first);
    await repositories.messages.insert(second);

    const siblings = await repositories.messages.listSiblings(conversation.id, userMessage.id);
    expect(siblings.map((message) => message.id)).toEqual([first.id, second.id]);
    const roots = await repositories.messages.listSiblings(conversation.id, null);
    expect(roots.map((message) => message.id)).toEqual([userMessage.id]);
  });
});

describe("user character addresses", () => {
  it("stores, updates and deletes the per-character address", async () => {
    const ownerId = await createUser("address-owner");
    const character = await createCharacter(ownerId);
    expect(await repositories.addresses.findByUserAndCharacter(ownerId, character.id)).toBeNull();

    await repositories.addresses.upsert({
      userId: ownerId,
      characterId: character.id,
      address: "阿澄",
      updatedAt: baseTime,
    });
    const stored = await repositories.addresses.findByUserAndCharacter(ownerId, character.id);
    expect(stored?.address).toBe("阿澄");

    await repositories.addresses.upsert({
      userId: ownerId,
      characterId: character.id,
      address: "小澄",
      updatedAt: new Date(baseTime.getTime() + 1000),
    });
    const updated = await repositories.addresses.findByUserAndCharacter(ownerId, character.id);
    expect(updated?.address).toBe("小澄");

    await repositories.addresses.delete(ownerId, character.id);
    expect(await repositories.addresses.findByUserAndCharacter(ownerId, character.id)).toBeNull();
  });
});
