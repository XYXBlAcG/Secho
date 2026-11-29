import {
  PostgresAttachmentRepository,
  PostgresSearchSettingsRepository,
} from "./chat-capability-repository.ts";
import type { DialoguePolicy } from "@secho/contracts";
import type {
  CharacterRecord,
  CharacterRepository,
  CharacterVersion,
  Conversation,
  ConversationRepository,
  ConversationWithLastMessage,
  AddCharacterVersionRecord,
  CreateCharacterRecord,
  CreateConversationRecord,
  LoreEntryDraft,
  Message,
  MessageRepository,
  PromptSnapshot,
  PromptSnapshotRepository,
  RecentlyActiveConversation,
  Repositories,
  UsageEvent,
  UsageRepository,
} from "@secho/core";
import { LlmProviderConfigSettingsAdapter } from "@secho/core";
import type { ChatMode, GeneratedImageDto } from "@secho/contracts";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { PostgresUserCharacterAddressRepository } from "./address-repository.ts";
import { PostgresLlmProviderConfigRepository } from "./llm-provider-config-repository.ts";
import {
  PostgresCharacterReferenceImageRepository,
  PostgresCharacterVisualProfileRepository,
  PostgresMediaAssetRepository,
  PostgresMediaProviderConfigRepository,
} from "./media-repository.ts";
import { PostgresChatTurnRepository } from "./chat-turn-repository.ts";
import { PostgresLoreEntryRepository } from "./lore-repository.ts";
import { PostgresProfileReviewRepository } from "./profile-review-repository.ts";
import { PostgresMemoryRepository } from "./memory-repository.ts";
import { PostgresMemoryDerivationRepository } from "./memory-derivation-repository.ts";
import { PostgresMemoryExtractionRunRepository } from "./extraction-run-repository.ts";
import { PostgresOutboxRepository } from "./outbox-repository.ts";
import { PostgresEvalRepository } from "./eval-repository.ts";
import {
  PostgresProactiveFeedbackRepository,
  PostgresProactivePreferencesRepository,
  PostgresProactiveTriggerRepository,
} from "./proactive-repository.ts";
import { PostgresRelationshipRepository } from "./relationship-repository.ts";
import { PostgresTelegramRepository } from "./telegram-repository.ts";
import { PostgresTelegramGatewayRepository } from "./telegram-gateway-repository.ts";
import { PostgresTraitRepository } from "./trait-repository.ts";
import {
  characterVersions,
  characters,
  loreEntries,
  conversations,
  chatTurns,
  mediaAssets,
  messageMedia,
  messages,
  promptSnapshots,
  usageEvents,
  outbox,
} from "./schema/index.ts";

type CharacterRow = typeof characters.$inferSelect;
type CharacterVersionRow = typeof characterVersions.$inferSelect;
type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;
type PromptSnapshotRow = typeof promptSnapshots.$inferSelect;

type MessageColumns = Pick<
  MessageRow,
  | "id"
  | "conversationId"
  | "parentId"
  | "senderType"
  | "senderId"
  | "content"
  | "inputKey"
  | "roleState"
  | "stickerIntents"
  | "sources"
  | "promptSnapshotId"
  | "proactiveTriggerId"
  | "createdAt"
>;

type MessagePathRow = Omit<MessageColumns, "createdAt"> & { createdAtMs: number };

type ConversationFields = Pick<
  ConversationRow,
  | "id"
  | "ownerId"
  | "characterId"
  | "characterVersionId"
  | "mode"
  | "title"
  | "activeLeafMessageId"
  | "memoryCursorMessageId"
  | "createdAt"
>;

interface ConversationWithPreviewRow extends Record<string, unknown> {
  id: string;
  ownerId: string;
  characterId: string;
  characterVersionId: string;
  mode: Conversation["mode"];
  title: string | null;
  activeLeafMessageId: string | null;
  memoryCursorMessageId: string | null;
  createdAtMs: number;
  lastMessageAtMs: number | null;
  lastMessagePreview: string | null;
}

interface RecentlyActiveConversationRow extends Record<string, unknown> {
  ownerId: string;
  characterId: string;
  conversationId: string;
  lastMessageAtMs: number | null;
}

function toCharacterVersion(row: CharacterVersionRow): CharacterVersion {
  return {
    id: row.id,
    characterId: row.characterId,
    version: row.version,
    core: row.core,
    profile: row.profile,
    attributeWeights: row.attributeWeights,
    sourceCard: row.sourceCard,
    createdAt: row.createdAt,
  };
}

function toCharacterRecord(character: CharacterRow, version: CharacterVersionRow): CharacterRecord {
  return {
    id: character.id,
    ownerId: character.ownerId,
    name: character.name,
    nickname: character.nickname,
    visibility: character.visibility,
    personaFrozen: character.personaFrozen,
    currentVersionId: character.currentVersionId,
    currentVersion: toCharacterVersion(version),
    createdAt: character.createdAt,
  };
}

function toLoreEntryRow(characterVersionId: string, entry: LoreEntryDraft) {
  return {
    id: entry.id,
    characterVersionId,
    keys: entry.keys,
    secondaryKeys: entry.secondaryKeys,
    content: entry.content,
    enabled: entry.enabled,
    constant: entry.constant,
    selective: entry.selective,
    insertionOrder: entry.insertionOrder,
    position: entry.position,
    caseSensitive: entry.caseSensitive,
    name: entry.name,
  };
}

function toConversation(row: ConversationFields): Conversation {
  return {
    id: row.id,
    ownerId: row.ownerId,
    characterId: row.characterId,
    characterVersionId: row.characterVersionId,
    mode: row.mode,
    title: row.title,
    activeLeafMessageId: row.activeLeafMessageId,
    memoryCursorMessageId: row.memoryCursorMessageId,
    createdAt: row.createdAt,
  };
}

function toMessage(row: MessageColumns): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    parentId: row.parentId,
    senderType: row.senderType,
    senderId: row.senderId,
    content: row.content,
    inputKey: row.inputKey,
    roleState: row.roleState,
    ...(row.stickerIntents.length ? { stickerIntents: row.stickerIntents } : {}),
    ...(row.sources.length ? { sources: row.sources } : {}),
    promptSnapshotId: row.promptSnapshotId,
    proactiveTriggerId: row.proactiveTriggerId,
    createdAt: row.createdAt,
  };
}

function toPromptSnapshot(row: PromptSnapshotRow): PromptSnapshot {
  return {
    id: row.id,
    conversationId: row.conversationId,
    messageId: row.messageId,
    ...(row.trace.length ? { trace: row.trace } : {}),
    model: row.model,
    templateVersion: row.templateVersion,
    plan: row.plan,
    attributePlan: row.attributePlan,
    ...(row.policy === null ? {} : { policy: row.policy }),
    memoryIds: row.memoryIds,
    tokenCounts: row.tokenCounts,
    hash: row.hash,
    createdAt: row.createdAt,
  };
}

class PostgresCharacterRepository implements CharacterRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async deleteOwned(ownerId: string, characterId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const owned = await tx
        .select({ id: characters.id })
        .from(characters)
        .where(and(eq(characters.id, characterId), eq(characters.ownerId, ownerId)));
      if (!owned.length) return false;
      await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.characterId, characterId))
        .orderBy(asc(conversations.id))
        .for("update");
      await tx
        .delete(outbox)
        .where(
          sql`${outbox.payload}->>'characterId' = ${characterId} or ${outbox.conversationId} in (select id from conversations where character_id = ${characterId})`,
        );
      const deleted = await tx
        .delete(characters)
        .where(and(eq(characters.id, characterId), eq(characters.ownerId, ownerId)))
        .returning({ id: characters.id });
      return deleted.length > 0;
    });
  }

  async createWithVersion(input: CreateCharacterRecord): Promise<CharacterRecord> {
    const currentVersion: CharacterVersion = {
      id: input.versionId,
      characterId: input.id,
      version: 1,
      core: input.core,
      profile: input.profile,
      attributeWeights: input.attributeWeights,
      sourceCard: input.sourceCard,
      createdAt: input.createdAt,
    };
    await this.db.transaction(async (tx) => {
      await tx.insert(characters).values({
        id: input.id,
        ownerId: input.ownerId,
        name: input.name,
        nickname: input.nickname,
        visibility: "private",
        personaFrozen: input.personaFrozen,
        currentVersionId: input.versionId,
        createdAt: input.createdAt,
      });
      await tx.insert(characterVersions).values({
        id: input.versionId,
        characterId: input.id,
        version: 1,
        core: input.core,
        profile: input.profile,
        attributeWeights: input.attributeWeights,
        sourceCard: input.sourceCard,
        createdBy: input.ownerId,
        createdAt: input.createdAt,
      });
      if (input.loreEntries.length > 0) {
        await tx
          .insert(loreEntries)
          .values(input.loreEntries.map((entry) => toLoreEntryRow(input.versionId, entry)));
      }
    });
    return {
      id: input.id,
      ownerId: input.ownerId,
      name: input.name,
      nickname: input.nickname,
      visibility: "private",
      personaFrozen: input.personaFrozen,
      currentVersionId: currentVersion.id,
      currentVersion,
      createdAt: input.createdAt,
    };
  }

  async addVersion(input: AddCharacterVersionRecord): Promise<CharacterRecord> {
    return this.db.transaction(async (tx) => {
      const characterRows = await tx
        .select()
        .from(characters)
        .where(eq(characters.id, input.characterId))
        .limit(1);
      const character = characterRows[0];
      if (!character) throw new Error(`character ${input.characterId} 不存在`);
      const maxRows = await tx
        .select({ version: sql<number>`coalesce(max(${characterVersions.version}), 0)` })
        .from(characterVersions)
        .where(eq(characterVersions.characterId, input.characterId));
      const nextVersion = (maxRows[0]?.version ?? 0) + 1;
      const versionRow = {
        id: input.versionId,
        characterId: input.characterId,
        version: nextVersion,
        core: input.core,
        profile: input.profile,
        attributeWeights: input.attributeWeights,
        sourceCard: input.sourceCard,
        createdBy: input.createdBy,
        createdAt: input.createdAt,
      };
      await tx.insert(characterVersions).values(versionRow);
      if (input.loreEntries.length > 0) {
        await tx
          .insert(loreEntries)
          .values(input.loreEntries.map((entry) => toLoreEntryRow(input.versionId, entry)));
      }
      await tx
        .update(characters)
        .set({ currentVersionId: input.versionId })
        .where(eq(characters.id, input.characterId));
      return toCharacterRecord({ ...character, currentVersionId: input.versionId }, versionRow);
    });
  }

  async activateVersion(characterId: string, versionId: string): Promise<CharacterRecord> {
    return this.db.transaction(async (tx) => {
      const versionRows = await tx
        .select()
        .from(characterVersions)
        .where(eq(characterVersions.id, versionId))
        .limit(1);
      const version = versionRows[0];
      if (!version || version.characterId !== characterId)
        throw new Error(`version ${versionId} 不属于 character ${characterId}`);
      const updatedRows = await tx
        .update(characters)
        .set({ currentVersionId: versionId })
        .where(eq(characters.id, characterId))
        .returning();
      const character = updatedRows[0];
      if (!character) throw new Error(`character ${characterId} 不存在`);
      return toCharacterRecord(character, version);
    });
  }

  async setPersonaFrozen(
    ownerId: string,
    characterId: string,
    frozen: boolean,
  ): Promise<CharacterRecord | null> {
    const rows = await this.db
      .update(characters)
      .set({ personaFrozen: frozen })
      .where(and(eq(characters.id, characterId), eq(characters.ownerId, ownerId)))
      .returning({ id: characters.id });
    if (!rows[0]) return null;
    return this.findById(characterId);
  }

  async findById(id: string): Promise<CharacterRecord | null> {
    const rows = await this.db
      .select({ character: characters, version: characterVersions })
      .from(characters)
      .innerJoin(characterVersions, eq(characters.currentVersionId, characterVersions.id))
      .where(eq(characters.id, id))
      .limit(1);
    const row = rows[0];
    return row ? toCharacterRecord(row.character, row.version) : null;
  }

  async listVersions(characterId: string): Promise<CharacterVersion[]> {
    const rows = await this.db
      .select()
      .from(characterVersions)
      .where(eq(characterVersions.characterId, characterId))
      .orderBy(asc(characterVersions.version));
    return rows.map(toCharacterVersion);
  }

  async findVersion(versionId: string): Promise<CharacterVersion | null> {
    const rows = await this.db
      .select()
      .from(characterVersions)
      .where(eq(characterVersions.id, versionId))
      .limit(1);
    const row = rows[0];
    return row ? toCharacterVersion(row) : null;
  }

  async listByOwner(ownerId: string): Promise<CharacterRecord[]> {
    const rows = await this.db
      .select({ character: characters, version: characterVersions })
      .from(characters)
      .innerJoin(characterVersions, eq(characters.currentVersionId, characterVersions.id))
      .where(eq(characters.ownerId, ownerId))
      .orderBy(asc(characters.createdAt));
    return rows.map((row) => toCharacterRecord(row.character, row.version));
  }
}

class PostgresConversationRepository implements ConversationRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async lock(id: string): Promise<Conversation | null> {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .for("update");
    return row ? toConversation(row) : null;
  }

  async create(input: CreateConversationRecord): Promise<Conversation> {
    await this.db.insert(conversations).values({
      id: input.id,
      ownerId: input.ownerId,
      characterId: input.characterId,
      characterVersionId: input.characterVersionId,
      mode: input.mode,
      title: input.title,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    });
    return {
      id: input.id,
      ownerId: input.ownerId,
      characterId: input.characterId,
      characterVersionId: input.characterVersionId,
      mode: input.mode,
      title: input.title,
      activeLeafMessageId: null,
      memoryCursorMessageId: null,
      createdAt: input.createdAt,
    };
  }

  async findById(id: string): Promise<Conversation | null> {
    const rows = await this.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);
    const row = rows[0];
    return row ? toConversation(row) : null;
  }

  async listByOwnerWithPreview(ownerId: string): Promise<ConversationWithLastMessage[]> {
    const result = await this.db.execute<ConversationWithPreviewRow>(sql`
      select
        c.id,
        c.owner_id as "ownerId",
        c.character_id as "characterId",
        c.character_version_id as "characterVersionId",
        c.mode,
        c.title,
        c.active_leaf_message_id as "activeLeafMessageId",
        c.memory_cursor_message_id as "memoryCursorMessageId",
        round(extract(epoch from c.created_at) * 1000)::double precision as "createdAtMs",
        round(extract(epoch from latest.created_at) * 1000)::double precision as "lastMessageAtMs",
        latest.preview as "lastMessagePreview"
      from conversations c
      left join lateral (
        select created_at, left(content, 80) as preview
        from messages
        where conversation_id = c.id
        order by created_at desc, id desc
        limit 1
      ) latest on true
      where c.owner_id = ${ownerId}
      order by coalesce(latest.created_at, c.created_at) desc, c.created_at desc, c.id
    `);
    return result.rows.map(({ createdAtMs, lastMessageAtMs, lastMessagePreview, ...row }) => ({
      ...toConversation({ ...row, createdAt: new Date(createdAtMs) }),
      lastMessage:
        lastMessageAtMs === null
          ? null
          : { createdAt: new Date(lastMessageAtMs), preview: lastMessagePreview ?? "" },
    }));
  }

  async listRecentlyActive(limit: number, mode?: ChatMode): Promise<RecentlyActiveConversation[]> {
    const modeFilter = mode === undefined ? sql`true` : sql`c.mode = ${mode}`;
    const result = await this.db.execute<RecentlyActiveConversationRow>(sql`
      select "ownerId", "characterId", "conversationId", "lastMessageAtMs"
      from (
        select
          c.owner_id as "ownerId",
          c.character_id as "characterId",
          c.id as "conversationId",
          case
            when latest.created_at is null then null
            else round(extract(epoch from latest.created_at) * 1000)::double precision
          end as "lastMessageAtMs",
          round(extract(epoch from coalesce(latest.created_at, c.created_at)) * 1000)::double precision as "activityAtMs",
          row_number() over (
            partition by c.owner_id, c.character_id
            order by coalesce(latest.created_at, c.created_at) desc, c.created_at desc, c.id desc
          ) as rank
        from conversations c
        left join lateral (
          select created_at
          from messages
          where conversation_id = c.id
          order by created_at desc, id desc
          limit 1
        ) latest on true
        where ${modeFilter}
      ) ranked
      where ranked.rank = 1
      order by ranked."activityAtMs" desc, ranked."conversationId"
      limit ${limit}
    `);
    return result.rows.map((row) => ({
      ownerId: row.ownerId,
      characterId: row.characterId,
      conversationId: row.conversationId,
      lastMessageAt: row.lastMessageAtMs === null ? null : new Date(row.lastMessageAtMs),
    }));
  }

  async setActiveLeaf(conversationId: string, messageId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .for("update");
      await tx
        .update(conversations)
        .set({ activeLeafMessageId: messageId, updatedAt: sql`now()` })
        .where(eq(conversations.id, conversationId));
      await tx
        .update(chatTurns)
        .set({ status: "idle", revision: sql`${chatTurns.revision} + 1`, leaseUntil: null })
        .where(eq(chatTurns.conversationId, conversationId));
    });
  }

  async setMemoryCursor(conversationId: string, messageId: string | null): Promise<void> {
    await this.db
      .update(conversations)
      .set({ memoryCursorMessageId: messageId, updatedAt: sql`now()` })
      .where(eq(conversations.id, conversationId));
  }
}

class PostgresMessageRepository implements MessageRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async findByInputKey(inputKey: string): Promise<Message | null> {
    const [row] = await this.db.select().from(messages).where(eq(messages.inputKey, inputKey));
    return row ? (await this.withAssociations([toMessage(row)]))[0]! : null;
  }

  async setRoleState(messageId: string, state: NonNullable<Message["roleState"]>): Promise<void> {
    await this.db.update(messages).set({ roleState: state }).where(eq(messages.id, messageId));
  }

  async insert(message: Message): Promise<void> {
    await this.db.insert(messages).values({
      id: message.id,
      conversationId: message.conversationId,
      parentId: message.parentId,
      senderType: message.senderType,
      senderId: message.senderId,
      content: message.content,
      inputKey: message.inputKey ?? null,
      roleState: message.roleState ?? null,
      stickerIntents: message.stickerIntents ?? [],
      sources: message.sources ?? [],
      promptSnapshotId: message.promptSnapshotId,
      proactiveTriggerId: message.proactiveTriggerId ?? null,
      createdAt: message.createdAt,
    });
  }

  async linkMedia(messageId: string, assetIds: readonly string[]): Promise<void> {
    if (assetIds.length === 0) return;
    const existing = await this.db
      .select({ assetId: messageMedia.assetId, position: messageMedia.position })
      .from(messageMedia)
      .where(eq(messageMedia.messageId, messageId));
    const linked = new Set(existing.map((row) => row.assetId));
    let position = existing.reduce((next, row) => Math.max(next, row.position + 1), 0);
    const values: Array<{ messageId: string; assetId: string; position: number }> = [];
    for (const assetId of assetIds) {
      if (linked.has(assetId)) continue;
      linked.add(assetId);
      values.push({ messageId, assetId, position });
      position += 1;
    }
    if (values.length > 0) await this.db.insert(messageMedia).values(values);
  }

  async findById(id: string): Promise<Message | null> {
    const rows = await this.db.select().from(messages).where(eq(messages.id, id)).limit(1);
    const row = rows[0];
    return row ? (await this.withAssociations([toMessage(row)]))[0]! : null;
  }

  async listSiblings(conversationId: string, parentId: string | null): Promise<Message[]> {
    const conditions =
      parentId === null
        ? and(eq(messages.conversationId, conversationId), isNull(messages.parentId))
        : and(eq(messages.conversationId, conversationId), eq(messages.parentId, parentId));
    const rows = await this.db
      .select()
      .from(messages)
      .where(conditions)
      .orderBy(asc(messages.createdAt), asc(messages.id));
    return this.withAssociations(rows.map(toMessage));
  }

  async listPathTo(messageId: string | null): Promise<Message[]> {
    if (messageId === null) return [];
    const result = await this.db.execute<MessagePathRow>(sql`
      with recursive ancestors as (
        select id, conversation_id, parent_id, sender_type, sender_id, content, prompt_snapshot_id, proactive_trigger_id, input_key, role_state, sticker_intents, sources, created_at, 0 as depth
        from messages
        where id = ${messageId}
        union all
        select m.id, m.conversation_id, m.parent_id, m.sender_type, m.sender_id, m.content, m.prompt_snapshot_id, m.proactive_trigger_id, m.input_key, m.role_state, m.sticker_intents, m.sources, m.created_at, a.depth + 1
        from messages m
        join ancestors a on m.id = a.parent_id
      )
      select id, conversation_id as "conversationId", parent_id as "parentId", sender_type as "senderType", sender_id as "senderId", content, prompt_snapshot_id as "promptSnapshotId", proactive_trigger_id as "proactiveTriggerId", input_key as "inputKey", role_state as "roleState", sticker_intents as "stickerIntents", sources, round(extract(epoch from created_at) * 1000)::double precision as "createdAtMs"
      from ancestors
      order by depth desc
    `);
    return this.withAssociations(
      result.rows.map(({ createdAtMs, ...row }) =>
        toMessage({ ...row, createdAt: new Date(createdAtMs) }),
      ),
    );
  }

  private async withAssociations(rows: Message[]): Promise<Message[]> {
    if (rows.length === 0) return rows;
    const ids = rows.map((row) => row.id);
    const linked = await this.db
      .select({
        messageId: messageMedia.messageId,
        id: mediaAssets.id,
        characterId: mediaAssets.characterId,
        mediaType: mediaAssets.mediaType,
        width: mediaAssets.width,
        height: mediaAssets.height,
        sha256: mediaAssets.sha256,
        createdAt: mediaAssets.createdAt,
      })
      .from(messageMedia)
      .innerJoin(mediaAssets, eq(messageMedia.assetId, mediaAssets.id))
      .where(inArray(messageMedia.messageId, ids))
      .orderBy(asc(messageMedia.messageId), asc(messageMedia.position));
    const mediaByMessage = new Map<string, GeneratedImageDto[]>();
    for (const row of linked) {
      const media: GeneratedImageDto = {
        id: row.id,
        characterId: row.characterId,
        mediaType: row.mediaType,
        width: row.width,
        height: row.height,
        sha256: row.sha256,
        createdAt: row.createdAt.toISOString(),
      };
      const images = mediaByMessage.get(row.messageId);
      if (images) images.push(media);
      else mediaByMessage.set(row.messageId, [media]);
    }
    const attachments = await new PostgresAttachmentRepository(this.db).infosByMessages(ids);
    return rows.map((row) => {
      const message: Message = { ...row };
      const media = mediaByMessage.get(row.id);
      if (media) message.media = media;
      const attachmentInfos = attachments.get(row.id);
      if (attachmentInfos) message.attachments = attachmentInfos;
      return message;
    });
  }
}

class PostgresPromptSnapshotRepository implements PromptSnapshotRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async setTrace(id: string, trace: NonNullable<PromptSnapshot["trace"]>): Promise<void> {
    await this.db.update(promptSnapshots).set({ trace }).where(eq(promptSnapshots.id, id));
  }

  async setPolicy(id: string, policy: DialoguePolicy | null): Promise<void> {
    await this.db.update(promptSnapshots).set({ policy }).where(eq(promptSnapshots.id, id));
  }

  async insert(snapshot: PromptSnapshot): Promise<void> {
    await this.db.insert(promptSnapshots).values({
      id: snapshot.id,
      conversationId: snapshot.conversationId,
      messageId: snapshot.messageId,
      model: snapshot.model,
      templateVersion: snapshot.templateVersion,
      trace: snapshot.trace ?? [],
      plan: snapshot.plan,
      attributePlan: snapshot.attributePlan,
      policy: snapshot.policy ?? null,
      memoryIds: snapshot.memoryIds,
      tokenCounts: snapshot.tokenCounts,
      hash: snapshot.hash,
      createdAt: snapshot.createdAt,
    });
  }

  async findById(id: string): Promise<PromptSnapshot | null> {
    const rows = await this.db
      .select()
      .from(promptSnapshots)
      .where(eq(promptSnapshots.id, id))
      .limit(1);
    const row = rows[0];
    return row ? toPromptSnapshot(row) : null;
  }
}

class PostgresUsageRepository implements UsageRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(event: UsageEvent): Promise<void> {
    await this.db.insert(usageEvents).values({
      id: event.id,
      userId: event.userId,
      conversationId: event.conversationId,
      kind: event.kind,
      model: event.model,
      inputTokens: event.inputTokens,
      estimated: event.estimated ?? false,
      outputTokens: event.outputTokens,
      latencyMs: event.latencyMs,
      createdAt: event.createdAt,
    });
  }
}

export function createRepositories(executor: DbExecutor): Repositories {
  const llmProviderConfigs = new PostgresLlmProviderConfigRepository(executor);
  return {
    chatTurns: new PostgresChatTurnRepository(executor),
    attachments: new PostgresAttachmentRepository(executor),
    eval: new PostgresEvalRepository(executor),
    searchSettings: new PostgresSearchSettingsRepository(executor),
    characters: new PostgresCharacterRepository(executor),
    conversations: new PostgresConversationRepository(executor),
    messages: new PostgresMessageRepository(executor),
    snapshots: new PostgresPromptSnapshotRepository(executor),
    usage: new PostgresUsageRepository(executor),
    llmSettings: new LlmProviderConfigSettingsAdapter(llmProviderConfigs),
    llmProviderConfigs,
    mediaProviders: new PostgresMediaProviderConfigRepository(executor),
    visualProfiles: new PostgresCharacterVisualProfileRepository(executor),
    referenceImages: new PostgresCharacterReferenceImageRepository(executor),
    mediaAssets: new PostgresMediaAssetRepository(executor),
    lore: new PostgresLoreEntryRepository(executor),
    profileReviews: new PostgresProfileReviewRepository(executor),
    proactivePreferences: new PostgresProactivePreferencesRepository(executor),
    proactiveTriggers: new PostgresProactiveTriggerRepository(executor),
    proactiveFeedback: new PostgresProactiveFeedbackRepository(executor),
    telegram: new PostgresTelegramRepository(executor),
    telegramGateway: new PostgresTelegramGatewayRepository(executor),
    addresses: new PostgresUserCharacterAddressRepository(executor),
    memory: new PostgresMemoryRepository(executor),
    memoryDerivations: new PostgresMemoryDerivationRepository(executor),
    extractionRuns: new PostgresMemoryExtractionRunRepository(executor),
    outbox: new PostgresOutboxRepository(executor),
    relationships: new PostgresRelationshipRepository(executor),
    traits: new PostgresTraitRepository(executor),
  };
}
