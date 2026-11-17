import { randomUUID } from "node:crypto";
import { compilePrompt } from "@secho/contracts";
import type { CharacterCore, CharacterProfile, PromptPlan } from "@secho/contracts";
import { CharacterService, parseCharacterCard } from "@secho/core";
import type {
  CharacterRecord,
  Conversation,
  CreateCharacterRecord,
  Memory,
  MemoryDraft,
  Message,
  MessageSenderType,
  PromptSnapshot,
  RelationshipState,
  Repositories,
  TraitEvidence,
  TraitUpdate,
  UnitOfWork,
  UsageEvent,
} from "@secho/core";
import { asc, eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import {
  characterVersions,
  characters,
  conversations,
  loreEntries,
  memories,
  memoryDerivations,
  outbox,
  relationshipStates,
  traitEvidence,
  traitUpdates,
  usageEvents,
  users,
} from "./schema/index.ts";
import { createUnitOfWork } from "./unit-of-work.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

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

async function createCharacter(
  ownerId: string,
  createdAt: Date = baseTime,
  profile: CharacterProfile | null = null,
): Promise<CharacterRecord> {
  return repositories.characters.createWithVersion({
    id: newId(),
    ownerId,
    name: "小满",
    nickname: null,
    personaFrozen: false,
    versionId: newId(),
    core,
    profile,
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
    inputKey: null,
    roleState: null,
    promptSnapshotId: input.promptSnapshotId ?? null,
    proactiveTriggerId: null,
    createdAt: input.createdAt,
  };
}

function buildMemoryDraft(input: {
  userId: string;
  characterId: string;
  dedupeKey: string;
  content?: string;
  kind?: Memory["kind"];
  scope?: Memory["scope"];
  sensitivity?: Memory["sensitivity"];
  importance?: number;
  confidence?: number;
  sourceMessageIds?: string[];
  conversationId?: string | null;
  embedding?: number[] | null;
  createdAt?: Date;
  updatedAt?: Date;
}): MemoryDraft {
  return {
    id: newId(),
    userId: input.userId,
    characterId: input.characterId,
    conversationId: input.conversationId ?? null,
    realm: "companion",
    scope: input.scope ?? "character_user",
    kind: input.kind ?? "fact",
    content: input.content ?? "用户住在杭州",
    importance: input.importance ?? 7,
    confidence: input.confidence ?? 0.9,
    sensitivity: input.sensitivity ?? "normal",
    sourceMessageIds: input.sourceMessageIds ?? [],
    extractorVersion: "extract-v1",
    dedupeKey: input.dedupeKey,
    embedding: input.embedding ?? null,
    createdAt: input.createdAt ?? baseTime,
    updatedAt: input.updatedAt ?? baseTime,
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
      personaFrozen: false,
      versionId,
      core,
      profile: null,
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
      personaFrozen: false,
      currentVersionId: versionId,
      currentVersion: {
        id: versionId,
        characterId,
        version: 1,
        core,
        profile: null,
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
    expect(versionRows[0]?.profile).toBeNull();
  });

  it("persists the deep profile per version and reads null for versions without one", async () => {
    const ownerId = await createUser("profile-owner");
    const profile: CharacterProfile = {
      longDescription: "她把每本书按颜色摆回去。",
      speechStyle: "说话轻而慢。",
      relationships: "与常客保持距离。",
      worldSetting: "旧城区常年下雨。",
      greetingVariants: ["欢迎光临。"],
      quirks: ["会把书签收进铁盒"],
      exampleDialogues: [{ user: "今天有点累。", assistant: "坐一会儿吧。" }],
      stickerPacks: [],
    };
    const character = await createCharacter(ownerId, baseTime, profile);
    await expect(repositories.characters.findById(character.id)).resolves.toEqual(character);
    await expect(repositories.characters.findVersion(character.currentVersionId)).resolves.toEqual(
      character.currentVersion,
    );

    const second = await repositories.characters.addVersion({
      characterId: character.id,
      versionId: newId(),
      core,
      profile: null,
      attributeWeights: {},
      sourceCard: {},
      loreEntries: [],
      createdBy: ownerId,
      createdAt: new Date(baseTime.getTime() + 1000),
    });
    expect(second.currentVersion.profile).toBeNull();

    const versions = await repositories.characters.listVersions(character.id);
    expect(versions.map((version) => version.profile)).toEqual([profile, null]);
    const rows = await db
      .select()
      .from(characterVersions)
      .where(eq(characterVersions.characterId, character.id))
      .orderBy(asc(characterVersions.version));
    expect(rows[0]?.profile).toEqual(profile);
    expect(rows[1]?.profile).toBeNull();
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
      personaFrozen: false,
      versionId: existing.currentVersionId,
      core,
      profile: null,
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
      memoryCursorMessageId: null,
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

  it("lists conversations by latest activity with the latest message preview", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const newestActive = await createConversation(
      ownerId,
      character,
      new Date("2026-11-01T00:00:00.000Z"),
    );
    const idle = await createConversation(ownerId, character, new Date("2026-11-04T00:00:00.000Z"));
    const olderActive = await createConversation(
      ownerId,
      character,
      new Date("2026-11-02T00:00:00.000Z"),
    );
    const olderMessageAt = new Date("2026-11-03T00:00:00.000Z");
    await repositories.messages.insert(
      buildMessage({
        conversationId: olderActive.id,
        parentId: null,
        senderType: "user",
        senderId: ownerId,
        content: "字".repeat(100),
        createdAt: olderMessageAt,
      }),
    );
    await repositories.messages.insert(
      buildMessage({
        conversationId: newestActive.id,
        parentId: null,
        senderType: "character",
        senderId: character.id,
        content: "最后一句",
        createdAt: new Date("2026-11-05T00:00:00.000Z"),
      }),
    );
    const otherOwner = await createUser("other");
    const otherCharacter = await createCharacter(otherOwner);
    const otherConversation = await createConversation(
      otherOwner,
      otherCharacter,
      new Date("2026-11-06T00:00:00.000Z"),
    );

    const list = await repositories.conversations.listByOwnerWithPreview(ownerId);

    expect(list.map((conversation) => conversation.id)).toEqual([
      newestActive.id,
      idle.id,
      olderActive.id,
    ]);
    expect(list[0]).toMatchObject({
      ...newestActive,
      lastMessage: { createdAt: new Date("2026-11-05T00:00:00.000Z"), preview: "最后一句" },
    });
    expect(list[1]?.lastMessage).toBeNull();
    expect(list[2]).toMatchObject({
      ...olderActive,
      lastMessage: { createdAt: olderMessageAt, preview: "字".repeat(80) },
    });
    await expect(
      repositories.conversations.listByOwnerWithPreview(otherOwner),
    ).resolves.toMatchObject([{ ...otherConversation, lastMessage: null }]);
  });

  it("lists one most recently active conversation per user and character pair", async () => {
    const ownerA = await createUser("owner-a");
    const ownerB = await createUser("owner-b");
    const characterA1 = await createCharacter(ownerA);
    const characterA2 = await createCharacter(ownerA);
    const characterB = await createCharacter(ownerB);
    const idleButNewer = await createConversation(
      ownerA,
      characterA1,
      new Date("2026-11-05T00:00:00.000Z"),
    );
    const activeButOlder = await createConversation(
      ownerA,
      characterA1,
      new Date("2026-11-01T00:00:00.000Z"),
    );
    const secondCharacterConversation = await createConversation(
      ownerA,
      characterA2,
      new Date("2026-11-03T00:00:00.000Z"),
    );
    const otherOwnerConversation = await createConversation(
      ownerB,
      characterB,
      new Date("2026-11-04T00:00:00.000Z"),
    );
    const activeAt = new Date("2026-11-06T00:00:00.000Z");
    await repositories.messages.insert(
      buildMessage({
        conversationId: activeButOlder.id,
        parentId: null,
        senderType: "user",
        senderId: ownerA,
        content: "最近还好吗",
        createdAt: activeAt,
      }),
    );
    await repositories.messages.insert(
      buildMessage({
        conversationId: secondCharacterConversation.id,
        parentId: null,
        senderType: "character",
        senderId: characterA2.id,
        content: "在的",
        createdAt: new Date("2026-11-02T00:00:00.000Z"),
      }),
    );

    const list = await repositories.conversations.listRecentlyActive(10);

    expect(list.map((item) => item.conversationId)).toEqual([
      activeButOlder.id,
      otherOwnerConversation.id,
      secondCharacterConversation.id,
    ]);
    expect(list[0]).toEqual({
      ownerId: ownerA,
      characterId: characterA1.id,
      conversationId: activeButOlder.id,
      lastMessageAt: activeAt,
    });
    expect(list[1]).toEqual({
      ownerId: ownerB,
      characterId: characterB.id,
      conversationId: otherOwnerConversation.id,
      lastMessageAt: null,
    });
    expect(list.some((item) => item.conversationId === idleButNewer.id)).toBe(false);
    await expect(repositories.conversations.listRecentlyActive(1)).resolves.toMatchObject([
      { conversationId: activeButOlder.id },
    ]);
    await expect(repositories.conversations.listRecentlyActive(0)).resolves.toEqual([]);
  });

  it("moves the memory cursor independently of the active leaf", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    expect(conversation.memoryCursorMessageId).toBeNull();
    const message = buildMessage({
      conversationId: conversation.id,
      parentId: null,
      senderType: "user",
      senderId: ownerId,
      content: "从这一条开始记",
      createdAt: new Date("2026-11-02T08:02:00.000Z"),
    });
    await repositories.messages.insert(message);

    await repositories.conversations.setMemoryCursor(conversation.id, message.id);

    const withCursor = await repositories.conversations.findById(conversation.id);
    expect(withCursor?.memoryCursorMessageId).toBe(message.id);
    expect(withCursor?.activeLeafMessageId).toBeNull();

    await repositories.conversations.setMemoryCursor(conversation.id, null);
    await expect(repositories.conversations.findById(conversation.id)).resolves.toEqual(
      conversation,
    );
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

  it("round trips sticker intents attached to a message", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const message = {
      ...buildMessage({
        conversationId: conversation.id,
        parentId: null,
        senderType: "character",
        senderId: character.id,
        content: "好呀。",
        createdAt: new Date("2026-11-02T00:03:00.000Z"),
      }),
      stickerIntents: ["开心", "吃饭"],
    };

    await repositories.messages.insert(message);

    await expect(repositories.messages.findById(message.id)).resolves.toEqual(message);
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
      memoryIds: [],
      tokenCounts: { prompt: plan.totalTokens, contextWindow: 8192, reservedOutput: 512 },
      hash: plan.hash,
      createdAt: new Date("2026-11-02T00:03:00.000Z"),
    };

    await repositories.snapshots.insert(snapshot);

    await expect(repositories.snapshots.findById(snapshot.id)).resolves.toEqual(snapshot);
  });

  it("round trips the memory ids referenced by the prompt", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const plan: PromptPlan = compilePrompt(
      [
        {
          id: "memory",
          priority: 80,
          minTokens: 8,
          maxTokens: 64,
          trim: "drop",
          content: "你记得用户住在杭州",
        },
      ],
      { model: "fake-model", contextWindow: 8192, reservedOutput: 512 },
    );
    const memoryIds = [newId(), newId()];
    const snapshot: PromptSnapshot = {
      id: newId(),
      conversationId: conversation.id,
      messageId: null,
      model: "fake-model",
      templateVersion: "chat-v1",
      plan,
      attributePlan: null,
      memoryIds,
      tokenCounts: { prompt: plan.totalTokens, contextWindow: 8192, reservedOutput: 512 },
      hash: plan.hash,
      createdAt: new Date("2026-11-02T00:04:00.000Z"),
    };

    await repositories.snapshots.insert(snapshot);

    await expect(repositories.snapshots.findById(snapshot.id)).resolves.toEqual(snapshot);
  });

  it("round trips the dialogue policy through the snapshot", async () => {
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
    const policy = {
      speechActs: ["tease" as const],
      evidenceMessageIds: [],
      strategyId: null,
      register: "平声",
      sayIntention: false,
      factRefs: [],
    };
    const snapshot: PromptSnapshot = {
      id: newId(),
      conversationId: conversation.id,
      messageId: null,
      model: "fake-model",
      templateVersion: "chat-v16",
      plan,
      attributePlan: null,
      policy,
      memoryIds: [],
      tokenCounts: { prompt: plan.totalTokens, contextWindow: 8192, reservedOutput: 512 },
      hash: plan.hash,
      createdAt: new Date("2026-11-02T00:05:00.000Z"),
    };

    await repositories.snapshots.insert(snapshot);
    await expect(repositories.snapshots.findById(snapshot.id)).resolves.toEqual(snapshot);

    await repositories.snapshots.setPolicy(snapshot.id, { ...policy, register: "近" });
    await expect(repositories.snapshots.findById(snapshot.id)).resolves.toMatchObject({
      policy: { ...policy, register: "近" },
    });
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
      personaFrozen: false,
      versionId,
      core,
      profile: null,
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

describe("memory repository", () => {
  it("inserts a memory without embedding and reads it back as active", async () => {
    const ownerId = await createUser("memory-owner");
    const character = await createCharacter(ownerId);
    const draft = buildMemoryDraft({
      userId: ownerId,
      characterId: character.id,
      dedupeKey: "fact:city",
    });

    const inserted = await repositories.memory.insert(draft);

    expect(inserted).toEqual({ ...draft, status: "active", lastAccessedAt: null });
    await expect(repositories.memory.findById(draft.id)).resolves.toEqual(inserted);
  });

  it("round trips a 1536-dimensional embedding through pgvector", async () => {
    const ownerId = await createUser("memory-embedding");
    const character = await createCharacter(ownerId);
    const embedding = Array.from({ length: 1536 }, (_, index) => (index % 16) / 16);
    const draft = buildMemoryDraft({
      userId: ownerId,
      characterId: character.id,
      dedupeKey: "episode:rain",
      kind: "episode",
      embedding,
    });

    const inserted = await repositories.memory.insert(draft);
    expect(inserted.embedding).toEqual(embedding);
    await expect(repositories.memory.findById(draft.id)).resolves.toEqual(inserted);

    const dimensions = await pool.query<{ dimensions: number }>(
      "select vector_dims(embedding) as dimensions from memories where id = $1",
      [draft.id],
    );
    expect(dimensions.rows[0]?.dimensions).toBe(1536);

    const replacement = Array.from({ length: 1536 }, (_, index) => ((index + 8) % 16) / 16);
    const updated = await repositories.memory.update(
      draft.id,
      { embedding: replacement },
      new Date(baseTime.getTime() + 60_000),
    );
    expect(updated.embedding).toEqual(replacement);
    await expect(repositories.memory.findById(draft.id)).resolves.toEqual(updated);
  });

  it("finds a dedupe key only among active memories", async () => {
    const ownerId = await createUser("memory-dedupe");
    const character = await createCharacter(ownerId);
    const first = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: character.id, dedupeKey: "fact:city" }),
    );
    await expect(
      repositories.memory.findByDedupeKey(ownerId, character.id, "companion", "fact:city"),
    ).resolves.toEqual(first);
    await expect(
      repositories.memory.findByDedupeKey(ownerId, character.id, "companion", "fact:unknown"),
    ).resolves.toBeNull();

    const deletedAt = new Date(baseTime.getTime() + 60_000);
    const deleted = await repositories.memory.update(first.id, { status: "deleted" }, deletedAt);
    expect(deleted.status).toBe("deleted");
    await expect(
      repositories.memory.findByDedupeKey(ownerId, character.id, "companion", "fact:city"),
    ).resolves.toBeNull();

    const reinserted = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: "fact:city",
        content: "用户搬到了上海",
        createdAt: deletedAt,
        updatedAt: deletedAt,
      }),
    );
    await expect(
      repositories.memory.findByDedupeKey(ownerId, character.id, "companion", "fact:city"),
    ).resolves.toEqual(reinserted);
  });

  it("rejects a second active memory with the same dedupe key", async () => {
    const ownerId = await createUser("memory-unique");
    const character = await createCharacter(ownerId);
    const first = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: character.id, dedupeKey: "fact:city" }),
    );

    let error: unknown;
    try {
      await repositories.memory.insert(
        buildMemoryDraft({
          userId: ownerId,
          characterId: character.id,
          dedupeKey: "fact:city",
          content: "重复的记忆",
        }),
      );
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect((error as { cause?: { code?: string } }).cause?.code).toBe("23505");
    const rows = await db.select().from(memories);
    expect(rows.map((row) => row.id)).toEqual([first.id]);
  });

  it("lists memories by status and kind with a limit, newest update first", async () => {
    const ownerId = await createUser("memory-list");
    const character = await createCharacter(ownerId);
    const city = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: "fact:city",
        kind: "fact",
        content: "用户住在杭州",
        updatedAt: new Date("2026-11-02T00:00:00.000Z"),
      }),
    );
    const tea = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: "preference:tea",
        kind: "preference",
        content: "用户爱喝龙井",
        updatedAt: new Date("2026-11-03T00:00:00.000Z"),
      }),
    );
    const job = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: "fact:job",
        kind: "fact",
        content: "用户在设计新项目",
        updatedAt: new Date("2026-11-04T00:00:00.000Z"),
      }),
    );
    const deletedAt = new Date("2026-11-05T00:00:00.000Z");
    const deletedJob = await repositories.memory.update(job.id, { status: "deleted" }, deletedAt);

    await expect(
      repositories.memory.list({ userId: ownerId, characterId: character.id }),
    ).resolves.toEqual([tea, city]);
    await expect(
      repositories.memory.list({
        userId: ownerId,
        characterId: character.id,
        statuses: ["deleted"],
      }),
    ).resolves.toEqual([deletedJob]);
    await expect(
      repositories.memory.list({ userId: ownerId, characterId: character.id, kinds: ["fact"] }),
    ).resolves.toEqual([city]);
    await expect(
      repositories.memory.list({
        userId: ownerId,
        characterId: character.id,
        statuses: ["active", "deleted"],
        kinds: ["fact"],
      }),
    ).resolves.toEqual([deletedJob, city]);
    await expect(
      repositories.memory.list({ userId: ownerId, characterId: character.id, limit: 1 }),
    ).resolves.toEqual([tea]);
  });

  it("updates only the provided fields with the given updatedAt", async () => {
    const ownerId = await createUser("memory-update");
    const character = await createCharacter(ownerId);
    const inserted = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: character.id, dedupeKey: "fact:city" }),
    );
    const updatedAt = new Date(baseTime.getTime() + 60_000);
    const updated = await repositories.memory.update(
      inserted.id,
      { content: "用户搬到了上海", importance: 9, dedupeKey: "fact:city:shanghai" },
      updatedAt,
    );

    expect(updated).toEqual({
      ...inserted,
      content: "用户搬到了上海",
      importance: 9,
      dedupeKey: "fact:city:shanghai",
      updatedAt,
    });
    await expect(repositories.memory.findById(inserted.id)).resolves.toEqual(updated);

    const deletedAt = new Date(updatedAt.getTime() + 60_000);
    const deleted = await repositories.memory.update(inserted.id, { status: "deleted" }, deletedAt);
    expect(deleted).toEqual({ ...updated, status: "deleted", updatedAt: deletedAt });
  });

  it("touches the access time of the requested memories", async () => {
    const ownerId = await createUser("memory-touch");
    const character = await createCharacter(ownerId);
    const touched = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: character.id, dedupeKey: "fact:city" }),
    );
    const untouched = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: character.id, dedupeKey: "preference:tea" }),
    );
    const at = new Date(baseTime.getTime() + 60_000);

    await repositories.memory.touchAccessed([touched.id], at);

    await expect(repositories.memory.findById(touched.id)).resolves.toEqual({
      ...touched,
      lastAccessedAt: at,
    });
    await expect(repositories.memory.findById(untouched.id)).resolves.toEqual(untouched);

    const later = new Date(at.getTime() + 60_000);
    await repositories.memory.touchAccessed([touched.id, untouched.id], later);
    await expect(repositories.memory.findById(touched.id)).resolves.toEqual({
      ...touched,
      lastAccessedAt: later,
    });
    await expect(repositories.memory.findById(untouched.id)).resolves.toEqual({
      ...untouched,
      lastAccessedAt: later,
    });
  });

  it("isolates memories by user and character", async () => {
    const ownerId = await createUser("memory-owner");
    const otherOwnerId = await createUser("memory-other");
    const firstCharacter = await createCharacter(ownerId);
    const secondCharacter = await createCharacter(ownerId);
    const otherCharacter = await createCharacter(otherOwnerId);
    const first = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: firstCharacter.id, dedupeKey: "fact:city" }),
    );
    const second = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: secondCharacter.id,
        dedupeKey: "fact:city",
      }),
    );
    const third = await repositories.memory.insert(
      buildMemoryDraft({
        userId: otherOwnerId,
        characterId: otherCharacter.id,
        dedupeKey: "fact:city",
      }),
    );

    await expect(
      repositories.memory.list({ userId: ownerId, characterId: firstCharacter.id }),
    ).resolves.toEqual([first]);
    await expect(
      repositories.memory.list({ userId: ownerId, characterId: secondCharacter.id }),
    ).resolves.toEqual([second]);
    await expect(
      repositories.memory.list({ userId: otherOwnerId, characterId: firstCharacter.id }),
    ).resolves.toEqual([]);
    await expect(
      repositories.memory.findByDedupeKey(
        otherOwnerId,
        otherCharacter.id,
        "companion",
        "fact:city",
      ),
    ).resolves.toEqual(third);
  });

  it("filters conversation-scoped memories by the visible conversation only", async () => {
    const ownerId = await createUser("memory-visibility");
    const character = await createCharacter(ownerId);
    const currentConversation = await createConversation(ownerId, character);
    const otherConversation = await createConversation(ownerId, character);
    const characterMemory = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: "fact:city",
        conversationId: otherConversation.id,
        updatedAt: new Date("2026-11-02T00:00:00.000Z"),
      }),
    );
    const globalMemory = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: "fact:job",
        scope: "user_global",
        updatedAt: new Date("2026-11-03T00:00:00.000Z"),
      }),
    );
    const currentSummary = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: `summary:${currentConversation.id}`,
        scope: "conversation",
        kind: "summary",
        conversationId: currentConversation.id,
        updatedAt: new Date("2026-11-04T00:00:00.000Z"),
      }),
    );
    const otherSummary = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId: character.id,
        dedupeKey: `summary:${otherConversation.id}`,
        scope: "conversation",
        kind: "summary",
        conversationId: otherConversation.id,
        updatedAt: new Date("2026-11-05T00:00:00.000Z"),
      }),
    );

    await expect(
      repositories.memory.list({
        userId: ownerId,
        characterId: character.id,
        visibleInConversationId: currentConversation.id,
      }),
    ).resolves.toEqual([currentSummary, globalMemory, characterMemory]);
    await expect(
      repositories.memory.list({ userId: ownerId, characterId: character.id }),
    ).resolves.toEqual([otherSummary, currentSummary, globalMemory, characterMemory]);
    await expect(
      repositories.memory.list({
        userId: ownerId,
        characterId: character.id,
        visibleInConversationId: otherConversation.id,
      }),
    ).resolves.toEqual([otherSummary, globalMemory, characterMemory]);
  });
});

describe("outbox repository", () => {
  it("inserts pending events and lists them oldest first with a limit", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const first = {
      id: newId(),
      type: "memory.extract.requested",
      payload: { conversationId: conversation.id, turns: 6 },
      createdAt: new Date("2026-11-02T00:00:00.000Z"),
    };
    const second = {
      id: newId(),
      type: "memory.consolidate.requested",
      payload: { userId: "user-1" },
      createdAt: new Date("2026-11-02T00:01:00.000Z"),
    };

    await repositories.outbox.insert(second);
    await repositories.outbox.insert(first);

    await expect(repositories.outbox.listPending(10)).resolves.toEqual([
      { ...first, status: "pending", dispatchedAt: null },
      { ...second, status: "pending", dispatchedAt: null },
    ]);
    await expect(repositories.outbox.listPending(1)).resolves.toEqual([
      { ...first, status: "pending", dispatchedAt: null },
    ]);
  });

  it("marks the given events as dispatched with the dispatch time", async () => {
    const ownerId = await createUser("owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const first = {
      id: newId(),
      type: "memory.extract.requested",
      payload: { conversationId: conversation.id },
      createdAt: new Date("2026-11-02T00:00:00.000Z"),
    };
    const second = {
      id: newId(),
      type: "telegram.send.requested",
      payload: { chatId: "42" },
      createdAt: new Date("2026-11-02T00:01:00.000Z"),
    };
    await repositories.outbox.insert(first);
    await repositories.outbox.insert(second);
    const firstDispatchedAt = new Date("2026-11-02T00:02:00.000Z");
    const secondDispatchedAt = new Date("2026-11-02T00:03:00.000Z");

    await repositories.outbox.markDispatched([first.id], firstDispatchedAt);

    await expect(repositories.outbox.listPending(10)).resolves.toEqual([
      { ...second, status: "pending", dispatchedAt: null },
    ]);

    await repositories.outbox.markDispatched([second.id], secondDispatchedAt);

    await expect(repositories.outbox.listPending(10)).resolves.toEqual([]);
    const rows = await db.select().from(outbox).orderBy(asc(outbox.createdAt));
    expect(rows.map(({ id, status, dispatchedAt }) => ({ id, status, dispatchedAt }))).toEqual([
      { id: first.id, status: "dispatched", dispatchedAt: firstDispatchedAt },
      { id: second.id, status: "dispatched", dispatchedAt: secondDispatchedAt },
    ]);
  });
});

function buildRelationship(input: {
  userId: string;
  characterId: string;
  familiarity?: number;
  trust?: number;
  affection?: number;
  tension?: number;
  stage?: RelationshipState["stage"];
  intent?: RelationshipState["intent"];
  interactionCount?: number;
  lastInteractionAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}): RelationshipState {
  return {
    userId: input.userId,
    characterId: input.characterId,
    familiarity: input.familiarity ?? 0,
    trust: input.trust ?? 0,
    affection: input.affection ?? 0,
    tension: input.tension ?? 0,
    stage: input.stage ?? "stranger",
    intent: input.intent ?? "friend",
    interactionCount: input.interactionCount ?? 0,
    lastInteractionAt: input.lastInteractionAt ?? null,
    createdAt: input.createdAt ?? baseTime,
    updatedAt: input.updatedAt ?? input.createdAt ?? baseTime,
  };
}

function buildTraitEvidence(input: {
  userId: string;
  characterId: string;
  attributeId?: string;
  direction?: number;
  strength?: number;
  confidence?: number;
  kind?: TraitEvidence["kind"];
  sourceMessageIds?: string[];
  note?: string;
  createdAt?: Date;
}): TraitEvidence {
  return {
    id: newId(),
    userId: input.userId,
    characterId: input.characterId,
    attributeId: input.attributeId ?? "personality:gentle",
    direction: input.direction ?? 1,
    strength: input.strength ?? 3,
    confidence: input.confidence ?? 0.8,
    kind: input.kind ?? "explicit_preference",
    sourceMessageIds: input.sourceMessageIds ?? [],
    note: input.note ?? "用户喜欢温柔的语气",
    createdAt: input.createdAt ?? baseTime,
  };
}

function buildTraitUpdate(input: {
  userId: string;
  characterId: string;
  attributeId?: string;
  beforeWeight?: number;
  afterWeight?: number;
  reason?: string;
  evidenceIds?: string[];
  approvedBy?: TraitUpdate["approvedBy"];
  createdAt?: Date;
}): TraitUpdate {
  return {
    id: newId(),
    userId: input.userId,
    characterId: input.characterId,
    attributeId: input.attributeId ?? "personality:gentle",
    beforeWeight: input.beforeWeight ?? 50,
    afterWeight: input.afterWeight ?? 60,
    reason: input.reason ?? "用户明确表达偏好",
    evidenceIds: input.evidenceIds ?? [],
    approvedBy: input.approvedBy ?? "auto",
    createdAt: input.createdAt ?? baseTime,
  };
}

describe("relationship repository", () => {
  it("inserts the initial state and reads it back with dates", async () => {
    const ownerId = await createUser("relationship-owner");
    const character = await createCharacter(ownerId);
    const createdAt = new Date("2026-11-05T00:00:00.000Z");
    const state = buildRelationship({
      userId: ownerId,
      characterId: character.id,
      createdAt,
      updatedAt: createdAt,
    });

    await expect(repositories.relationships.find(ownerId, character.id)).resolves.toBeNull();
    await expect(repositories.relationships.upsert(state)).resolves.toEqual(state);
    await expect(repositories.relationships.find(ownerId, character.id)).resolves.toEqual(state);
    const rows = await db.select().from(relationshipStates);
    expect(rows).toHaveLength(1);
  });

  it("updates every field on conflict without creating a second row", async () => {
    const ownerId = await createUser("relationship-upsert");
    const character = await createCharacter(ownerId);
    const createdAt = new Date("2026-11-05T00:00:00.000Z");
    const initial = buildRelationship({
      userId: ownerId,
      characterId: character.id,
      createdAt,
      updatedAt: createdAt,
    });
    await repositories.relationships.upsert(initial);
    const lastInteractionAt = new Date("2026-11-06T08:30:00.000Z");
    const updatedAt = new Date("2026-11-06T09:00:00.000Z");
    const updated = buildRelationship({
      userId: ownerId,
      characterId: character.id,
      familiarity: 42,
      trust: 31,
      affection: 55,
      tension: 6,
      stage: "close",
      intent: "romantic",
      interactionCount: 12,
      lastInteractionAt,
      createdAt,
      updatedAt,
    });

    await expect(repositories.relationships.upsert(updated)).resolves.toEqual(updated);
    await expect(repositories.relationships.find(ownerId, character.id)).resolves.toEqual(updated);
    const rows = await db.select().from(relationshipStates);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      userId: ownerId,
      characterId: character.id,
      familiarity: 42,
      trust: 31,
      affection: 55,
      tension: 6,
      stage: "close",
      intent: "romantic",
      interactionCount: 12,
      lastInteractionAt,
      createdAt,
      updatedAt,
    });
  });

  it("isolates relationship states by user and character", async () => {
    const ownerId = await createUser("relationship-a");
    const otherOwnerId = await createUser("relationship-b");
    const firstCharacter = await createCharacter(ownerId);
    const secondCharacter = await createCharacter(ownerId);
    const otherCharacter = await createCharacter(otherOwnerId);
    const first = buildRelationship({ userId: ownerId, characterId: firstCharacter.id });
    const second = buildRelationship({ userId: ownerId, characterId: secondCharacter.id });
    const third = buildRelationship({ userId: otherOwnerId, characterId: otherCharacter.id });
    await repositories.relationships.upsert(first);
    await repositories.relationships.upsert(second);
    await repositories.relationships.upsert(third);

    await expect(repositories.relationships.find(ownerId, firstCharacter.id)).resolves.toEqual(
      first,
    );
    await expect(repositories.relationships.find(ownerId, secondCharacter.id)).resolves.toEqual(
      second,
    );
    await expect(repositories.relationships.find(otherOwnerId, otherCharacter.id)).resolves.toEqual(
      third,
    );
    await expect(
      repositories.relationships.find(otherOwnerId, firstCharacter.id),
    ).resolves.toBeNull();
  });
});

describe("trait repository", () => {
  it("appends evidence and lists it newest first with a limit", async () => {
    const ownerId = await createUser("trait-evidence");
    const character = await createCharacter(ownerId);
    const oldest = buildTraitEvidence({
      userId: ownerId,
      characterId: character.id,
      createdAt: new Date("2026-11-05T00:00:00.000Z"),
    });
    const middle = buildTraitEvidence({
      userId: ownerId,
      characterId: character.id,
      attributeId: "speech:casual",
      note: "用户不介意随意一点",
      createdAt: new Date("2026-11-05T01:00:00.000Z"),
    });
    const sourceMessageIds = [newId(), newId()];
    const newest = buildTraitEvidence({
      userId: ownerId,
      characterId: character.id,
      attributeId: "speech:casual",
      direction: -1,
      strength: 2,
      confidence: 0.6,
      kind: "negative_feedback",
      sourceMessageIds,
      note: "用户不喜欢太正式",
      createdAt: new Date("2026-11-05T02:00:00.000Z"),
    });
    await repositories.traits.appendEvidence(oldest);
    await repositories.traits.appendEvidence(middle);
    await repositories.traits.appendEvidence(newest);

    await expect(repositories.traits.listEvidence(ownerId, character.id, 10)).resolves.toEqual([
      newest,
      middle,
      oldest,
    ]);
    await expect(repositories.traits.listEvidence(ownerId, character.id, 2)).resolves.toEqual([
      newest,
      middle,
    ]);
    const rows = await db.select().from(traitEvidence);
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.id === newest.id)?.sourceMessageIds).toEqual(sourceMessageIds);
  });

  it("appends updates in batch and lists them newest first with a limit", async () => {
    const ownerId = await createUser("trait-updates");
    const character = await createCharacter(ownerId);
    const first = buildTraitUpdate({
      userId: ownerId,
      characterId: character.id,
      createdAt: new Date("2026-11-05T00:00:00.000Z"),
    });
    const second = buildTraitUpdate({
      userId: ownerId,
      characterId: character.id,
      attributeId: "speech:casual",
      beforeWeight: 55,
      afterWeight: 65,
      createdAt: new Date("2026-11-05T01:00:00.000Z"),
    });
    const third = buildTraitUpdate({
      userId: ownerId,
      characterId: character.id,
      attributeId: "speech:casual",
      beforeWeight: 65,
      afterWeight: 40,
      reason: "用户手动回滚",
      evidenceIds: [newId()],
      approvedBy: "user",
      createdAt: new Date("2026-11-05T02:00:00.000Z"),
    });

    await repositories.traits.appendUpdates([first, second]);
    await repositories.traits.appendUpdates([third]);
    await repositories.traits.appendUpdates([]);

    await expect(repositories.traits.listUpdates(ownerId, character.id, 10)).resolves.toEqual([
      third,
      second,
      first,
    ]);
    await expect(repositories.traits.listUpdates(ownerId, character.id, 2)).resolves.toEqual([
      third,
      second,
    ]);
    const rows = await db.select().from(traitUpdates);
    expect(rows).toHaveLength(3);
  });

  it("finds an update by id", async () => {
    const ownerId = await createUser("trait-find-update");
    const character = await createCharacter(ownerId);
    const update = buildTraitUpdate({ userId: ownerId, characterId: character.id });
    await repositories.traits.appendUpdates([update]);

    await expect(repositories.traits.findUpdate(update.id)).resolves.toEqual(update);
    await expect(repositories.traits.findUpdate(newId())).resolves.toBeNull();
  });

  it("lists distinct user character pairs with update activity", async () => {
    const ownerId = await createUser("trait-pairs-a");
    const otherOwnerId = await createUser("trait-pairs-b");
    const firstCharacter = await createCharacter(ownerId);
    const secondCharacter = await createCharacter(ownerId);
    const evidenceOnlyCharacter = await createCharacter(ownerId);
    const otherCharacter = await createCharacter(otherOwnerId);
    await repositories.traits.appendEvidence(
      buildTraitEvidence({ userId: ownerId, characterId: evidenceOnlyCharacter.id }),
    );
    await repositories.traits.appendUpdates([
      buildTraitUpdate({ userId: ownerId, characterId: firstCharacter.id }),
      buildTraitUpdate({ userId: ownerId, characterId: secondCharacter.id }),
      buildTraitUpdate({ userId: ownerId, characterId: firstCharacter.id }),
      buildTraitUpdate({ userId: otherOwnerId, characterId: otherCharacter.id }),
    ]);

    const pairs = (await repositories.traits.listPairs()).sort(
      (left, right) =>
        left.userId.localeCompare(right.userId) ||
        left.characterId.localeCompare(right.characterId),
    );
    const expected = [
      { userId: ownerId, characterId: firstCharacter.id },
      { userId: ownerId, characterId: secondCharacter.id },
      { userId: otherOwnerId, characterId: otherCharacter.id },
    ].sort(
      (left, right) =>
        left.userId.localeCompare(right.userId) ||
        left.characterId.localeCompare(right.characterId),
    );
    expect(pairs).toEqual(expected);
  });

  it("isolates evidence and updates by user and character", async () => {
    const ownerId = await createUser("trait-tenant-a");
    const otherOwnerId = await createUser("trait-tenant-b");
    const firstCharacter = await createCharacter(ownerId);
    const otherCharacter = await createCharacter(otherOwnerId);
    const firstEvidence = buildTraitEvidence({
      userId: ownerId,
      characterId: firstCharacter.id,
    });
    const otherEvidence = buildTraitEvidence({
      userId: otherOwnerId,
      characterId: otherCharacter.id,
    });
    await repositories.traits.appendEvidence(firstEvidence);
    await repositories.traits.appendEvidence(otherEvidence);
    const firstUpdate = buildTraitUpdate({ userId: ownerId, characterId: firstCharacter.id });
    const otherUpdate = buildTraitUpdate({
      userId: otherOwnerId,
      characterId: otherCharacter.id,
    });
    await repositories.traits.appendUpdates([firstUpdate, otherUpdate]);

    await expect(repositories.traits.listEvidence(ownerId, firstCharacter.id, 10)).resolves.toEqual(
      [firstEvidence],
    );
    await expect(
      repositories.traits.listEvidence(otherOwnerId, firstCharacter.id, 10),
    ).resolves.toEqual([]);
    await expect(repositories.traits.listUpdates(ownerId, firstCharacter.id, 10)).resolves.toEqual([
      firstUpdate,
    ]);
    await expect(repositories.traits.listUpdates(ownerId, otherCharacter.id, 10)).resolves.toEqual(
      [],
    );
  });
});

const snapshotCard = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "沈见微",
    description: core.description,
    personality: core.personality,
    scenario: core.scenario,
    first_mes: core.firstMessage,
    mes_example: core.exampleDialogue,
    tags: ["傲娇"],
    extensions: {
      source: "audit-r07",
      secho: {
        profile: {
          speechStyle: "说话轻而慢。",
          quirks: ["会把书签收进铁盒"],
        },
      },
    },
    character_book: {
      entries: [
        {
          keys: ["书店"],
          content: "书店在旧城区。",
          insertion_order: 1,
          position: "before_char",
          name: "书店",
        },
        {
          keys: [],
          content: "旧城区常年下雨。",
          constant: true,
          name: "天气",
        },
      ],
    },
  },
};

describe("character version snapshot", () => {
  it("persists the inherited source card and lore entries for a new version", async () => {
    const ownerId = await createUser("snapshot-owner");
    const characterId = newId();
    const firstVersionId = newId();
    const parsed = parseCharacterCard(snapshotCard);
    const character = await repositories.characters.createWithVersion({
      id: characterId,
      ownerId,
      name: parsed.name,
      nickname: parsed.nickname,
      personaFrozen: false,
      versionId: firstVersionId,
      core: parsed.core,
      profile: parsed.profile,
      attributeWeights: {},
      sourceCard: parsed.sourceCard,
      loreEntries: parsed.loreEntries.map((entry) => ({ ...entry, id: newId() })),
      createdAt: baseTime,
    });
    const firstLore = await repositories.lore.listByCharacterVersion(firstVersionId);
    expect(firstLore).toHaveLength(2);

    const secondVersionId = newId();
    const secondCore: CharacterCore = { ...parsed.core, description: "会在打烊后留一盏灯。" };
    const createdAt = new Date(baseTime.getTime() + 1000);
    const record = await repositories.characters.addVersion({
      characterId,
      versionId: secondVersionId,
      core: secondCore,
      profile: character.currentVersion.profile,
      attributeWeights: { tsundere: { weight: 85, locked: false } },
      sourceCard: character.currentVersion.sourceCard,
      loreEntries: firstLore.map((entry) => ({ ...entry, id: newId() })),
      createdBy: ownerId,
      createdAt,
    });

    expect(record.currentVersion).toEqual({
      id: secondVersionId,
      characterId,
      version: 2,
      core: secondCore,
      profile: parsed.profile,
      attributeWeights: { tsundere: { weight: 85, locked: false } },
      sourceCard: parsed.sourceCard,
      createdAt,
    });
    const versionRows = await db
      .select()
      .from(characterVersions)
      .where(eq(characterVersions.characterId, characterId))
      .orderBy(asc(characterVersions.version));
    expect(versionRows.map((row) => row.version)).toEqual([1, 2]);
    expect(versionRows[1]?.sourceCard).toEqual(parsed.sourceCard);

    const secondLore = await repositories.lore.listByCharacterVersion(secondVersionId);
    expect(secondLore).toHaveLength(2);
    expect(secondLore.map((entry) => entry.characterVersionId)).toEqual([
      secondVersionId,
      secondVersionId,
    ]);
    expect(secondLore.map((entry) => entry.name)).toEqual(["天气", "书店"]);
    expect(secondLore[1]).toMatchObject({ keys: ["书店"], content: "书店在旧城区。" });
    expect(secondLore.map((entry) => entry.id)).not.toEqual(firstLore.map((entry) => entry.id));
    await expect(repositories.lore.listByCharacterVersion(firstVersionId)).resolves.toEqual(
      firstLore,
    );
  });

  it("keeps the world book and extensions across import, version save and export", async () => {
    const ownerId = await createUser("card-snapshot-owner");
    const charactersService = new CharacterService({
      characters: repositories.characters,
      lore: repositories.lore,
      addresses: repositories.addresses,
      ids: { next: () => newId() },
      clock: { now: () => new Date("2026-11-15T09:00:00.000Z") },
    });
    const parsed = parseCharacterCard(snapshotCard);
    const imported = await charactersService.importCard(ownerId, parsed);
    const editedCore: CharacterCore = { ...parsed.core, description: "会在打烊后留一盏灯。" };
    const updated = await charactersService.createVersion(ownerId, imported.id, {
      core: editedCore,
      attributeWeights: { tsundere: { weight: 85, locked: false } },
    });

    const exported = await charactersService.exportCard(ownerId, imported.id, "v2");
    expect(exported.data.character_book).toEqual(snapshotCard.data.character_book);
    expect(exported.data.extensions).toEqual({
      source: "audit-r07",
      secho: { profile: parsed.profile },
    });
    expect(exported.data.description).toBe(editedCore.description);

    const rows = await db
      .select()
      .from(loreEntries)
      .where(eq(loreEntries.characterVersionId, updated.currentVersion.id))
      .orderBy(asc(loreEntries.insertionOrder));
    expect(rows.map((row) => row.name)).toEqual(["天气", "书店"]);
    expect(rows.map((row) => row.characterVersionId)).toEqual([
      updated.currentVersion.id,
      updated.currentVersion.id,
    ]);
    const firstVersionRows = await db
      .select()
      .from(loreEntries)
      .where(eq(loreEntries.characterVersionId, imported.currentVersion.id));
    expect(firstVersionRows).toHaveLength(2);
  });
});

describe("memory extraction runs", () => {
  it("stores pending runs, finds them by conversation and marks them applied", async () => {
    const ownerId = await createUser("extraction-run-owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const run = await repositories.extractionRuns.insert({
      id: newId(),
      conversationId: conversation.id,
      userId: ownerId,
      characterId: character.id,
      windowStartMessageId: newId(),
      windowEndMessageId: newId(),
      payload: {
        memoryIds: [],
        sourceMessageIds: [],
        relationshipSignals: { familiarity: 2 },
        traitSignals: [],
        messageCount: 6,
      },
      status: "pending",
      attempts: 0,
      createdAt: baseTime,
      appliedAt: null,
    });

    expect(run.status).toBe("pending");
    const pending = await repositories.extractionRuns.findPendingByConversation(conversation.id);
    expect(pending.map((item) => item.id)).toEqual([run.id]);
    expect((await repositories.extractionRuns.findById(run.id))?.payload).toMatchObject({
      messageCount: 6,
      relationshipSignals: { familiarity: 2 },
    });

    const appliedAt = new Date(baseTime.getTime() + 1000);
    const applied = await repositories.extractionRuns.markApplied(run.id, appliedAt);
    expect(applied).toMatchObject({ status: "applied", appliedAt });
    expect(
      await repositories.extractionRuns.findPendingByConversation(conversation.id),
    ).toHaveLength(0);
    expect(await repositories.extractionRuns.markApplied(run.id, appliedAt)).toBeNull();

    await repositories.extractionRuns.incrementAttempts(run.id);
    expect((await repositories.extractionRuns.findById(run.id))?.attempts).toBe(1);
  });

  it("rejects a second pending run for the same window", async () => {
    const ownerId = await createUser("extraction-run-unique");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const windowEndMessageId = newId();
    const payload = {
      memoryIds: [],
      sourceMessageIds: [],
      relationshipSignals: {},
      traitSignals: [],
      messageCount: 6,
    };
    const baseRun = {
      conversationId: conversation.id,
      userId: ownerId,
      characterId: character.id,
      windowStartMessageId: newId(),
      windowEndMessageId,
      payload,
      status: "pending" as const,
      attempts: 0,
      createdAt: baseTime,
      appliedAt: null,
    };
    await repositories.extractionRuns.insert({ id: newId(), ...baseRun });
    await expect(repositories.extractionRuns.insert({ id: newId(), ...baseRun })).rejects.toThrow();
  });
});

describe("memory derivations", () => {
  async function seedDerivationGraph(ownerId: string, characterId: string) {
    const root = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId, dedupeKey: "fact:root" }),
    );
    const middle = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId,
        dedupeKey: "summary:middle",
        kind: "summary",
      }),
    );
    const leaf = await repositories.memory.insert(
      buildMemoryDraft({
        userId: ownerId,
        characterId,
        dedupeKey: "summary:leaf",
        kind: "summary",
      }),
    );
    return { root, middle, leaf };
  }

  it("stores derivation links and lists direct and recursive descendants", async () => {
    const ownerId = await createUser("derivation-owner");
    const character = await createCharacter(ownerId);
    const { root, middle, leaf } = await seedDerivationGraph(ownerId, character.id);
    const createdAt = new Date(baseTime.getTime() + 1000);

    await repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: middle.id,
        sourceMemoryId: root.id,
        kind: "conversation_summary",
        createdAt,
      },
      { derivedMemoryId: leaf.id, sourceMemoryId: middle.id, kind: "reflection", createdAt },
    ]);

    await expect(repositories.memoryDerivations.listDerivedIds(root.id)).resolves.toEqual([
      middle.id,
    ]);
    await expect(repositories.memoryDerivations.listDerivedIds(leaf.id)).resolves.toEqual([]);
    const descendants = await repositories.memoryDerivations.listDescendantDerivedIds(root.id);
    expect(descendants.sort()).toEqual([leaf.id, middle.id].sort());

    await repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: middle.id,
        sourceMemoryId: root.id,
        kind: "conversation_summary",
        createdAt,
      },
    ]);
    await expect(repositories.memoryDerivations.listDerivedIds(root.id)).resolves.toHaveLength(1);
  });

  it("cascades derivation rows when a source or derived memory is hard deleted", async () => {
    const ownerId = await createUser("derivation-cascade");
    const character = await createCharacter(ownerId);
    const { root, middle, leaf } = await seedDerivationGraph(ownerId, character.id);
    await repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: middle.id,
        sourceMemoryId: root.id,
        kind: "conversation_summary",
        createdAt: baseTime,
      },
      {
        derivedMemoryId: leaf.id,
        sourceMemoryId: middle.id,
        kind: "reflection",
        createdAt: baseTime,
      },
    ]);

    await db.delete(memories).where(eq(memories.id, root.id));
    const afterSourceDelete = await db.select().from(memoryDerivations);
    expect(afterSourceDelete).toHaveLength(1);

    await db.delete(memories).where(eq(memories.id, middle.id));
    await expect(db.select().from(memoryDerivations)).resolves.toEqual([]);
  });
});

describe("profile review sensitivity and invalidation", () => {
  async function seedReview(input: {
    ownerId: string;
    characterId: string;
    memoryIds: string[];
    sensitivity: "normal" | "sensitive" | "secret";
    createdAt: Date;
  }) {
    return repositories.profileReviews.insert({
      id: newId(),
      userId: input.ownerId,
      characterId: input.characterId,
      content: "我目前记住的你",
      memoryIds: input.memoryIds,
      sensitivity: input.sensitivity,
      status: "pending",
      createdAt: input.createdAt,
      reviewedAt: null,
      invalidatedAt: null,
    });
  }

  it("round trips sensitivity and invalidates reviews containing the deleted memory", async () => {
    const ownerId = await createUser("profile-review-owner");
    const character = await createCharacter(ownerId);
    const firstMemory = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: character.id, dedupeKey: "fact:first" }),
    );
    const secondMemory = await repositories.memory.insert(
      buildMemoryDraft({ userId: ownerId, characterId: character.id, dedupeKey: "fact:second" }),
    );
    const firstReview = await seedReview({
      ownerId,
      characterId: character.id,
      memoryIds: [firstMemory.id, secondMemory.id],
      sensitivity: "secret",
      createdAt: baseTime,
    });
    const secondReview = await seedReview({
      ownerId,
      characterId: character.id,
      memoryIds: [secondMemory.id],
      sensitivity: "normal",
      createdAt: new Date(baseTime.getTime() + 1000),
    });

    expect(await repositories.profileReviews.findById(firstReview.id)).toMatchObject({
      sensitivity: "secret",
      invalidatedAt: null,
    });
    await expect(
      repositories.profileReviews.listPending(ownerId, character.id),
    ).resolves.toHaveLength(2);

    const invalidatedAt = new Date(baseTime.getTime() + 60_000);
    await expect(
      repositories.profileReviews.markInvalidatedByMemoryIds([firstMemory.id], invalidatedAt),
    ).resolves.toBe(1);
    expect(await repositories.profileReviews.findById(firstReview.id)).toMatchObject({
      invalidatedAt,
    });
    await expect(repositories.profileReviews.findById(secondReview.id)).resolves.toMatchObject({
      invalidatedAt: null,
    });
    await expect(repositories.profileReviews.listPending(ownerId, character.id)).resolves.toEqual([
      secondReview,
    ]);

    await expect(
      repositories.profileReviews.markInvalidatedByMemoryIds([firstMemory.id], invalidatedAt),
    ).resolves.toBe(0);
    await expect(
      repositories.profileReviews.markInvalidatedByMemoryIds(
        [secondMemory.id],
        new Date(baseTime.getTime() + 120_000),
      ),
    ).resolves.toBe(1);
    await expect(repositories.profileReviews.listPending(ownerId, character.id)).resolves.toEqual(
      [],
    );
  });
});
