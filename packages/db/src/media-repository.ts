import type {
  CharacterReferenceImage,
  CharacterReferenceImageRepository,
  CharacterVisualProfile,
  CharacterVisualProfileRepository,
  MediaAsset,
  MediaAssetRepository,
  MediaProviderConfig,
  MediaProviderConfigRepository,
} from "@secho/core";
import { and, asc, desc, eq, max } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import {
  characterReferenceImages,
  characterVisualProfiles,
  mediaAssets,
  mediaProviderConfigs,
} from "./schema/index.ts";

type MediaProviderConfigRow = typeof mediaProviderConfigs.$inferSelect;
type CharacterVisualProfileRow = typeof characterVisualProfiles.$inferSelect;
type CharacterReferenceImageRow = typeof characterReferenceImages.$inferSelect;
type MediaAssetRow = typeof mediaAssets.$inferSelect;

function toProviderConfig(row: MediaProviderConfigRow): MediaProviderConfig {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    kind: row.kind,
    baseUrl: row.baseUrl,
    apiKeyCiphertext: row.apiKeyCiphertext,
    apiKeyHint: row.apiKeyHint,
    workflow: row.workflow,
    mapping: row.mapping,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toVisualProfile(row: CharacterVisualProfileRow): CharacterVisualProfile {
  return {
    characterId: row.characterId,
    appearancePrompt: row.appearancePrompt,
    style: row.style,
    negativePrompt: row.negativePrompt,
    seedLock: row.seedLock,
    providerId: row.providerId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toReferenceImage(row: CharacterReferenceImageRow): CharacterReferenceImage {
  return {
    id: row.id,
    characterId: row.characterId,
    mediaType: row.mediaType,
    width: row.width,
    height: row.height,
    sha256: row.sha256,
    data: row.data,
    position: row.position,
    createdAt: row.createdAt,
  };
}

function toMediaAsset(row: MediaAssetRow): MediaAsset {
  return {
    id: row.id,
    ownerId: row.ownerId,
    characterId: row.characterId,
    mediaType: row.mediaType,
    width: row.width,
    height: row.height,
    sha256: row.sha256,
    data: row.data,
    providerConfigId: row.providerConfigId,
    prompt: row.prompt,
    negativePrompt: row.negativePrompt,
    seed: row.seed,
    params: row.params,
    createdAt: row.createdAt,
  };
}

export class PostgresMediaProviderConfigRepository implements MediaProviderConfigRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async listByUser(userId: string): Promise<MediaProviderConfig[]> {
    const rows = await this.db
      .select()
      .from(mediaProviderConfigs)
      .where(eq(mediaProviderConfigs.userId, userId))
      .orderBy(asc(mediaProviderConfigs.createdAt), asc(mediaProviderConfigs.id));
    return rows.map(toProviderConfig);
  }

  async findById(id: string): Promise<MediaProviderConfig | null> {
    const rows = await this.db
      .select()
      .from(mediaProviderConfigs)
      .where(eq(mediaProviderConfigs.id, id))
      .limit(1);
    const row = rows[0];
    return row ? toProviderConfig(row) : null;
  }

  async findActiveByUser(userId: string): Promise<MediaProviderConfig | null> {
    const rows = await this.db
      .select()
      .from(mediaProviderConfigs)
      .where(and(eq(mediaProviderConfigs.userId, userId), eq(mediaProviderConfigs.isActive, true)))
      .orderBy(asc(mediaProviderConfigs.updatedAt))
      .limit(1);
    const row = rows[0];
    return row ? toProviderConfig(row) : null;
  }

  async create(config: MediaProviderConfig): Promise<MediaProviderConfig> {
    const rows = await this.db
      .insert(mediaProviderConfigs)
      .values({
        id: config.id,
        userId: config.userId,
        name: config.name,
        kind: config.kind,
        baseUrl: config.baseUrl,
        apiKeyCiphertext: config.apiKeyCiphertext,
        apiKeyHint: config.apiKeyHint,
        workflow: config.workflow,
        mapping: config.mapping,
        isActive: config.isActive,
        createdAt: config.createdAt,
        updatedAt: config.updatedAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("创建媒体 Provider 配置失败");
    return toProviderConfig(row);
  }

  async update(config: MediaProviderConfig): Promise<MediaProviderConfig> {
    const rows = await this.db
      .update(mediaProviderConfigs)
      .set({
        name: config.name,
        baseUrl: config.baseUrl,
        apiKeyCiphertext: config.apiKeyCiphertext,
        apiKeyHint: config.apiKeyHint,
        workflow: config.workflow,
        mapping: config.mapping,
        isActive: config.isActive,
        updatedAt: config.updatedAt,
      })
      .where(eq(mediaProviderConfigs.id, config.id))
      .returning();
    const row = rows[0];
    if (!row) throw new Error("更新媒体 Provider 配置失败");
    return toProviderConfig(row);
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(mediaProviderConfigs).where(eq(mediaProviderConfigs.id, id));
  }

  async activate(userId: string, id: string): Promise<MediaProviderConfig | null> {
    return this.db.transaction(async (tx) => {
      const targets = await tx
        .select()
        .from(mediaProviderConfigs)
        .where(and(eq(mediaProviderConfigs.id, id), eq(mediaProviderConfigs.userId, userId)))
        .limit(1);
      if (!targets[0]) return null;
      await tx
        .update(mediaProviderConfigs)
        .set({ isActive: false })
        .where(
          and(eq(mediaProviderConfigs.userId, userId), eq(mediaProviderConfigs.isActive, true)),
        );
      const rows = await tx
        .update(mediaProviderConfigs)
        .set({ isActive: true })
        .where(eq(mediaProviderConfigs.id, id))
        .returning();
      const row = rows[0];
      return row ? toProviderConfig(row) : null;
    });
  }
}

export class PostgresCharacterVisualProfileRepository implements CharacterVisualProfileRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async find(characterId: string): Promise<CharacterVisualProfile | null> {
    const rows = await this.db
      .select()
      .from(characterVisualProfiles)
      .where(eq(characterVisualProfiles.characterId, characterId))
      .limit(1);
    const row = rows[0];
    return row ? toVisualProfile(row) : null;
  }

  async upsert(profile: CharacterVisualProfile): Promise<CharacterVisualProfile> {
    const rows = await this.db
      .insert(characterVisualProfiles)
      .values({
        characterId: profile.characterId,
        appearancePrompt: profile.appearancePrompt,
        style: profile.style,
        negativePrompt: profile.negativePrompt,
        seedLock: profile.seedLock,
        providerId: profile.providerId,
        createdAt: profile.createdAt,
        updatedAt: profile.updatedAt,
      })
      .onConflictDoUpdate({
        target: characterVisualProfiles.characterId,
        set: {
          appearancePrompt: profile.appearancePrompt,
          style: profile.style,
          negativePrompt: profile.negativePrompt,
          seedLock: profile.seedLock,
          providerId: profile.providerId,
          updatedAt: profile.updatedAt,
        },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存角色视觉档案失败");
    return toVisualProfile(row);
  }
}

export class PostgresCharacterReferenceImageRepository implements CharacterReferenceImageRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async list(characterId: string): Promise<CharacterReferenceImage[]> {
    const rows = await this.db
      .select()
      .from(characterReferenceImages)
      .where(eq(characterReferenceImages.characterId, characterId))
      .orderBy(asc(characterReferenceImages.position));
    return rows.map(toReferenceImage);
  }

  async find(characterId: string, imageId: string): Promise<CharacterReferenceImage | null> {
    const rows = await this.db
      .select()
      .from(characterReferenceImages)
      .where(
        and(
          eq(characterReferenceImages.characterId, characterId),
          eq(characterReferenceImages.id, imageId),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toReferenceImage(row) : null;
  }

  async findBySha(characterId: string, sha256: string): Promise<CharacterReferenceImage | null> {
    const rows = await this.db
      .select()
      .from(characterReferenceImages)
      .where(
        and(
          eq(characterReferenceImages.characterId, characterId),
          eq(characterReferenceImages.sha256, sha256),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toReferenceImage(row) : null;
  }

  async insert(image: CharacterReferenceImage): Promise<CharacterReferenceImage> {
    const rows = await this.db
      .insert(characterReferenceImages)
      .values({
        id: image.id,
        characterId: image.characterId,
        mediaType: image.mediaType,
        width: image.width,
        height: image.height,
        sha256: image.sha256,
        data: image.data,
        position: image.position,
        createdAt: image.createdAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存角色参考图失败");
    return toReferenceImage(row);
  }

  async delete(characterId: string, imageId: string): Promise<boolean> {
    const rows = await this.db
      .delete(characterReferenceImages)
      .where(
        and(
          eq(characterReferenceImages.characterId, characterId),
          eq(characterReferenceImages.id, imageId),
        ),
      )
      .returning({ id: characterReferenceImages.id });
    return rows.length > 0;
  }

  async maxPosition(characterId: string): Promise<number | null> {
    const rows = await this.db
      .select({ position: max(characterReferenceImages.position) })
      .from(characterReferenceImages)
      .where(eq(characterReferenceImages.characterId, characterId));
    const value = rows[0]?.position;
    return value === null || value === undefined ? null : Number(value);
  }
}

export class PostgresMediaAssetRepository implements MediaAssetRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(asset: MediaAsset): Promise<MediaAsset> {
    const rows = await this.db
      .insert(mediaAssets)
      .values({
        id: asset.id,
        ownerId: asset.ownerId,
        characterId: asset.characterId,
        mediaType: asset.mediaType,
        width: asset.width,
        height: asset.height,
        sha256: asset.sha256,
        data: asset.data,
        providerConfigId: asset.providerConfigId,
        prompt: asset.prompt,
        negativePrompt: asset.negativePrompt,
        seed: asset.seed,
        params: asset.params,
        createdAt: asset.createdAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存生成图片失败");
    return toMediaAsset(row);
  }

  async findById(id: string): Promise<MediaAsset | null> {
    const rows = await this.db.select().from(mediaAssets).where(eq(mediaAssets.id, id)).limit(1);
    const row = rows[0];
    return row ? toMediaAsset(row) : null;
  }

  async listByCharacter(ownerId: string, characterId: string): Promise<MediaAsset[]> {
    const rows = await this.db
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.ownerId, ownerId), eq(mediaAssets.characterId, characterId)))
      .orderBy(desc(mediaAssets.createdAt));
    return rows.map(toMediaAsset);
  }
}
