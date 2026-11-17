import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CharacterService,
  ChatService,
  ConversationService,
  createDefaultProactivePreferences,
} from "@secho/core";
import { ChatPromptComposer } from "@secho/llm";
import { createCoreFixture, StubLlmProvider } from "../../core/src/testing/in-memory.ts";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase, type DatabaseHandle } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import { createUnitOfWork } from "./unit-of-work.ts";

let database: DatabaseHandle;
beforeAll(() => {
  database = createDatabase(resolveTestDatabaseUrl(process.env));
});
afterAll(async () => {
  await database.pool.end();
});
beforeEach(async () => {
  await database.pool.query("truncate users, outbox cascade");
});

async function setup() {
  const provider = new StubLlmProvider({ text: "第一句，<secho:split>第二句？" });
  delete provider.streamText;
  const f = createCoreFixture({ llm: provider, composer: new ChatPromptComposer() });
  const repositories = createRepositories(database.db);
  const unitOfWork = createUnitOfWork(database.db);
  const ids = { next: randomUUID };
  const ownerId = randomUUID();
  await database.pool.query("insert into users(id, name, email) values ($1, $2, $3)", [
    ownerId,
    "测试用户",
    `${ownerId}@example.com`,
  ]);
  const deps = { ...f, repositories, unitOfWork, ids };
  const characters = new CharacterService({
    ...deps,
    characters: repositories.characters,
    addresses: repositories.addresses,
    lore: repositories.lore,
  });
  const conversations = new ConversationService({
    ...deps,
    characters: repositories.characters,
    conversations: repositories.conversations,
    messages: repositories.messages,
    snapshots: repositories.snapshots,
  });
  const character = await characters.create(ownerId, {
    name: "角色",
    core: {
      description: "测试角色",
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
  });
  const conversation = await conversations.create(ownerId, {
    characterId: character.id,
    mode: "companion",
  });
  const chat = new ChatService(deps);
  return {
    f,
    deps,
    repositories,
    unitOfWork,
    provider,
    ownerId,
    characters,
    conversations,
    character,
    conversation,
    chat,
  };
}

describe("persistent conversation turns and deletion", () => {
  it("serializes concurrent intake, deduplicates retries and resumes after service restart", async () => {
    const t = await setup();
    const input = {
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      content: "第一条",
      inputKey: "one",
      channel: "telegram" as const,
      telegramChatId: "-1116",
    };
    const results = await Promise.all([t.chat.accept(input), t.chat.accept(input)]);
    expect(results[0]?.id).toBe(results[1]?.id);
    await t.chat.accept({ ...input, content: "第二条", inputKey: "two" });
    expect(
      (await t.conversations.listMessages(t.ownerId, t.conversation.id)).map((m) => m.content),
    ).toEqual(["第一条", "第二条"]);
    t.f.clock.advance(1500);
    const restarted = new ChatService(t.deps);
    await Promise.all([restarted.processPending(), t.chat.processPending()]);
    expect(t.provider.requests).toHaveLength(1);
    expect(await t.conversations.listMessages(t.ownerId, t.conversation.id)).toHaveLength(3);
    const outbound = await database.pool.query<{ conversation_id: string; text: string }>(
      "select conversation_id, text from telegram_outbound_messages order by created_at",
    );
    expect(outbound.rows.filter((row) => row.text).map((row) => row.text)).toEqual([
      "第一句",
      "第二句？",
    ]);
    expect(outbound.rows.every((row) => row.conversation_id === t.conversation.id)).toBe(true);
  });

  it("prevents a late generation from committing across a branch switch away and back", async () => {
    const t = await setup();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const ready = new Promise<void>((r) => {
      started = r;
    });
    const original = t.provider.generateText.bind(t.provider);
    t.provider.generateText = async (request) => {
      started();
      await gate;
      return original(request);
    };
    const first = await t.chat.accept({
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      content: "一",
      inputKey: "1",
    });
    const second = await t.chat.accept({
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      content: "二",
      inputKey: "2",
    });
    t.f.clock.advance(1500);
    const work = t.chat.processPending();
    await ready;
    await t.repositories.conversations.setActiveLeaf(t.conversation.id, first.id);
    await t.repositories.conversations.setActiveLeaf(t.conversation.id, second.id);
    release();
    await work;
    expect(await t.conversations.listMessages(t.ownerId, t.conversation.id)).toHaveLength(2);
    expect(
      (await database.pool.query<{ n: number }>("select count(*)::int n from usage_events"))
        .rows[0]!.n,
    ).toBe(1);
  });

  it("cascades all character versions, branch messages, state, pending output and event payloads", async () => {
    const t = await setup();
    for await (const _event of t.chat.send({
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      content: "hello",
      channel: "telegram",
    })) {
      void _event;
    }
    await t.chat.accept({
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      content: "待答",
      inputKey: "pending",
      channel: "telegram",
      telegramChatId: "-1116",
    });
    t.f.clock.advance(1500);
    await t.chat.processPending();
    const path = await t.repositories.messages.listPathTo(
      (await t.repositories.conversations.findById(t.conversation.id))!.activeLeafMessageId,
    );
    const now = t.f.clock.now();
    await t.characters.createVersion(t.ownerId, t.character.id, {
      core: { ...t.character.currentVersion.core, description: "第二版" },
      attributeWeights: {},
    });
    const leaf = path.at(-1)!;
    for await (const event of t.chat.regenerate({
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      messageId: leaf.id,
    })) {
      void event;
    }
    const memory = {
      userId: t.ownerId,
      characterId: t.character.id,
      conversationId: t.conversation.id,
      realm: "companion" as const,
      scope: "character_user" as const,
      kind: "fact" as const,
      content: "测试记忆",
      importance: 5,
      confidence: 1,
      sensitivity: "normal" as const,
      sourceMessageIds: [path[0]!.id],
      extractorVersion: "test",
      embedding: null,
      createdAt: now,
      updatedAt: now,
    };
    const source = await t.repositories.memory.insert({
      ...memory,
      id: randomUUID(),
      dedupeKey: "source",
    });
    const derived = await t.repositories.memory.insert({
      ...memory,
      id: randomUUID(),
      dedupeKey: "derived",
    });
    await t.repositories.memoryDerivations.insertMany([
      {
        derivedMemoryId: derived.id,
        sourceMemoryId: source.id,
        kind: "conversation_summary",
        createdAt: now,
      },
    ]);
    await t.repositories.proactivePreferences.upsert(
      createDefaultProactivePreferences(t.ownerId, t.character.id, now),
    );
    await t.repositories.proactiveTriggers.insert({
      id: randomUUID(),
      userId: t.ownerId,
      characterId: t.character.id,
      conversationId: t.conversation.id,
      kind: "memory_followup",
      reason: "测试",
      score: 1,
      status: "pending",
      messageId: null,
      createdAt: now,
      decidedAt: null,
      sentAt: null,
    });
    await t.repositories.extractionRuns.insert({
      id: randomUUID(),
      conversationId: t.conversation.id,
      userId: t.ownerId,
      characterId: t.character.id,
      windowStartMessageId: path[0]!.id,
      windowEndMessageId: leaf.id,
      payload: {
        memoryIds: [source.id],
        sourceMessageIds: [path[0]!.id],
        relationshipSignals: {},
        traitSignals: [],
        messageCount: path.length,
      },
      status: "pending",
      attempts: 0,
      createdAt: now,
      appliedAt: null,
    });
    await t.repositories.traits.appendEvidence({
      id: randomUUID(),
      userId: t.ownerId,
      characterId: t.character.id,
      attributeId: "frank",
      direction: 1,
      strength: 2,
      confidence: 1,
      kind: "correction",
      sourceMessageIds: [path[0]!.id],
      note: "测试",
      createdAt: now,
    });
    await t.repositories.profileReviews.insert({
      id: randomUUID(),
      userId: t.ownerId,
      characterId: t.character.id,
      content: "测试",
      memoryIds: [source.id],
      sensitivity: "normal",
      status: "pending",
      createdAt: now,
      reviewedAt: null,
      invalidatedAt: null,
    });
    await database.pool.query(
      "insert into telegram_links(id,user_id,chat_id,status,active_conversation_id) values ($1,$2,-1116,'active',$3)",
      [randomUUID(), t.ownerId, t.conversation.id],
    );
    await expect(t.characters.delete("other", t.character.id)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await t.characters.delete(t.ownerId, t.character.id);
    for (const table of [
      "memories",
      "memory_derivations",
      "memory_extraction_runs",
      "trait_evidence",
      "profile_reviews",
      "proactive_preferences",
      "proactive_triggers",
      "characters",
      "character_versions",
      "conversations",
      "messages",
      "prompt_snapshots",
      "chat_turns",
      "usage_events",
      "outbox",
      "telegram_outbound_messages",
      "relationship_states",
    ]) {
      expect(
        (await database.pool.query<{ n: number }>(`select count(*)::int n from ${table}`)).rows[0]!
          .n,
        table,
      ).toBe(0);
    }
    expect(
      (
        await database.pool.query<{ active_conversation_id: string | null }>(
          "select active_conversation_id from telegram_links",
        )
      ).rows[0]!.active_conversation_id,
    ).toBeNull();
  });

  it("does not resurrect a deleted character when generation finishes", async () => {
    const t = await setup();
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const ready = new Promise<void>((r) => {
      started = r;
    });
    const original = t.provider.generateText.bind(t.provider);
    t.provider.generateText = async (request) => {
      started();
      await gate;
      return original(request);
    };
    await t.chat.accept({
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      content: "一",
      inputKey: "1",
    });
    t.f.clock.advance(1500);
    const work = t.chat.processPending();
    await ready;
    await t.characters.delete(t.ownerId, t.character.id);
    release();
    await work;
    expect(
      (await database.pool.query<{ n: number }>("select count(*)::int n from messages")).rows[0]!.n,
    ).toBe(0);
    expect(
      (await database.pool.query<{ n: number }>("select count(*)::int n from chat_turns")).rows[0]!
        .n,
    ).toBe(0);
  });
});
