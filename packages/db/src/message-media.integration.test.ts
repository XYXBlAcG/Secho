import { randomUUID } from "node:crypto";
import type { CharacterCore } from "@secho/contracts";
import type { CharacterRecord, Conversation, MediaAsset, Message, Repositories } from "@secho/core";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import { users } from "./schema/index.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const core: CharacterCore = {
  description: "银发红瞳的少女。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

const baseTime = new Date("2026-11-01T00:00:00.000Z");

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

async function createUser(label: string): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({ id, name: label, email: `${id}@example.com` });
  return id;
}

async function createCharacter(ownerId: string): Promise<CharacterRecord> {
  return repositories.characters.createWithVersion({
    id: randomUUID(),
    ownerId,
    name: "小满",
    nickname: null,
    personaFrozen: false,
    versionId: randomUUID(),
    core,
    profile: null,
    attributeWeights: {},
    sourceCard: {},
    loreEntries: [],
    createdAt: baseTime,
  });
}

async function createConversation(
  ownerId: string,
  character: CharacterRecord,
): Promise<Conversation> {
  return repositories.conversations.create({
    id: randomUUID(),
    ownerId,
    characterId: character.id,
    characterVersionId: character.currentVersionId,
    mode: "companion",
    title: character.name,
    createdAt: baseTime,
  });
}

async function insertMessage(
  conversation: Conversation,
  senderType: Message["senderType"],
  content: string,
  parentId: string | null = null,
): Promise<Message> {
  const message: Message = {
    id: randomUUID(),
    conversationId: conversation.id,
    parentId,
    senderType,
    senderId: senderType === "user" ? conversation.ownerId : conversation.characterId,
    content,
    promptSnapshotId: null,
    createdAt: new Date(baseTime.getTime() + 1000),
  };
  await repositories.messages.insert(message);
  return message;
}

async function insertAsset(
  ownerId: string,
  characterId: string,
  label: string,
): Promise<MediaAsset> {
  return repositories.mediaAssets.insert({
    id: randomUUID(),
    ownerId,
    characterId,
    mediaType: "image/png",
    width: 64,
    height: 96,
    sha256: label.padEnd(64, "0"),
    data: new Uint8Array([1, 2, 3]),
    providerConfigId: null,
    prompt: `prompt-${label}`,
    negativePrompt: "",
    seed: 1,
    params: {},
    createdAt: new Date(baseTime.getTime() + 2000),
  });
}

async function mediaRows(messageId: string): Promise<Array<{ assetId: string; position: number }>> {
  const result = await pool.query<{ asset_id: string; position: number }>(
    "select asset_id, position from message_media where message_id = $1 order by position",
    [messageId],
  );
  return result.rows.map((row) => ({ assetId: row.asset_id, position: row.position }));
}

describe("message media persistence", () => {
  it("links assets to messages in order and returns them on every message read", async () => {
    const ownerId = await createUser("media-owner");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const userMessage = await insertMessage(conversation, "user", "发张照片看看");
    const assistantMessage = await insertMessage(
      conversation,
      "character",
      "给你看看。",
      userMessage.id,
    );
    const first = await insertAsset(ownerId, character.id, "a");
    const second = await insertAsset(ownerId, character.id, "b");

    expect((await repositories.messages.findById(assistantMessage.id))?.media).toBeUndefined();
    await repositories.messages.linkMedia(assistantMessage.id, [first.id, second.id]);

    const stored = await repositories.messages.findById(assistantMessage.id);
    expect(stored?.media?.map((image) => image.id)).toEqual([first.id, second.id]);
    expect(stored?.media?.[0]).toMatchObject({
      characterId: character.id,
      mediaType: "image/png",
      width: 64,
      height: 96,
      sha256: first.sha256,
    });
    const path = await repositories.messages.listPathTo(assistantMessage.id);
    expect(path.map((message) => message.id)).toEqual([userMessage.id, assistantMessage.id]);
    expect(path[1]?.media?.map((image) => image.id)).toEqual([first.id, second.id]);
    expect(
      (await repositories.messages.listSiblings(conversation.id, userMessage.id))[0]?.media,
    ).toHaveLength(2);
  });

  it("keeps repeated links idempotent and appends new assets after existing ones", async () => {
    const ownerId = await createUser("media-idempotent");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const message = await insertMessage(conversation, "character", "给你看看。");
    const first = await insertAsset(ownerId, character.id, "a");
    const second = await insertAsset(ownerId, character.id, "b");
    const third = await insertAsset(ownerId, character.id, "c");

    await repositories.messages.linkMedia(message.id, [first.id, first.id]);
    await repositories.messages.linkMedia(message.id, [first.id, second.id]);
    await repositories.messages.linkMedia(message.id, [third.id]);

    expect(await mediaRows(message.id)).toEqual([
      { assetId: first.id, position: 0 },
      { assetId: second.id, position: 1 },
      { assetId: third.id, position: 2 },
    ]);
    expect(
      (await repositories.messages.findById(message.id))?.media?.map((image) => image.id),
    ).toEqual([first.id, second.id, third.id]);
  });

  it("scopes linked media to the message owner and reads no foreign media", async () => {
    const ownerId = await createUser("media-isolated-owner");
    const otherId = await createUser("media-isolated-other");
    const ownerCharacter = await createCharacter(ownerId);
    const otherCharacter = await createCharacter(otherId);
    const ownerConversation = await createConversation(ownerId, ownerCharacter);
    const otherConversation = await createConversation(otherId, otherCharacter);
    const ownerMessage = await insertMessage(ownerConversation, "character", "我的照片");
    const otherMessage = await insertMessage(otherConversation, "character", "别人的照片");
    const ownerAsset = await insertAsset(ownerId, ownerCharacter.id, "owner");
    const otherAsset = await insertAsset(otherId, otherCharacter.id, "other");

    await repositories.messages.linkMedia(ownerMessage.id, [ownerAsset.id]);
    await repositories.messages.linkMedia(otherMessage.id, [otherAsset.id]);

    expect(
      (await repositories.messages.findById(ownerMessage.id))?.media?.map((image) => image.id),
    ).toEqual([ownerAsset.id]);
    expect(
      (await repositories.messages.findById(otherMessage.id))?.media?.map((image) => image.id),
    ).toEqual([otherAsset.id]);
    expect((await repositories.messages.listPathTo(ownerMessage.id))[0]?.media).toHaveLength(1);
  });

  it("cascades links when messages, assets or characters are deleted", async () => {
    const ownerId = await createUser("media-cascade");
    const character = await createCharacter(ownerId);
    const conversation = await createConversation(ownerId, character);
    const firstMessage = await insertMessage(conversation, "character", "第一张");
    const secondMessage = await insertMessage(conversation, "character", "第二张");
    const firstAsset = await insertAsset(ownerId, character.id, "a");
    const secondAsset = await insertAsset(ownerId, character.id, "b");
    await repositories.messages.linkMedia(firstMessage.id, [firstAsset.id]);
    await repositories.messages.linkMedia(secondMessage.id, [secondAsset.id]);

    await pool.query("delete from messages where id = $1", [firstMessage.id]);
    expect(await mediaRows(firstMessage.id)).toEqual([]);
    expect(await repositories.mediaAssets.findById(firstAsset.id)).not.toBeNull();

    await pool.query("delete from media_assets where id = $1", [secondAsset.id]);
    expect(await mediaRows(secondMessage.id)).toEqual([]);
    expect(await repositories.messages.findById(secondMessage.id)).not.toBeNull();

    const thirdMessage = await insertMessage(conversation, "character", "第三张");
    const thirdAsset = await insertAsset(ownerId, character.id, "c");
    await repositories.messages.linkMedia(thirdMessage.id, [thirdAsset.id]);
    await repositories.characters.deleteOwned(ownerId, character.id);
    expect(await mediaRows(thirdMessage.id)).toEqual([]);
    expect(await repositories.messages.findById(thirdMessage.id)).toBeNull();
    expect(await repositories.mediaAssets.findById(thirdAsset.id)).toBeNull();
  });
});
