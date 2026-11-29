import { randomUUID } from "node:crypto";
import type {
  CharacterReferenceImage,
  CharacterVisualProfile,
  MediaAsset,
  MediaProviderConfig,
} from "@secho/core";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import { characters, users } from "./schema/index.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const baseTime = new Date("2026-11-20T00:00:00.000Z");

const mapping = {
  promptNodeId: "6",
  promptInput: "text",
  negativeNodeId: "7",
  negativeInput: "text",
  seedNodeId: "3",
  seedInput: "seed",
  widthNodeId: "5",
  widthInput: "width",
  heightNodeId: "5",
  heightInput: "height",
};

let db: Database;
let pool: Pool;
let repositories: ReturnType<typeof createRepositories>;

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
  await pool.query("truncate users cascade");
});

async function createUser(label: string): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({ id, name: label, email: `${id}@example.com` });
  return id;
}

async function createCharacter(ownerId: string): Promise<string> {
  const id = randomUUID();
  await db.insert(characters).values({
    id,
    ownerId,
    name: "小满",
    currentVersionId: randomUUID(),
    createdAt: baseTime,
  });
  return id;
}

function providerConfig(
  userId: string,
  patch: Partial<MediaProviderConfig> = {},
): MediaProviderConfig {
  return {
    id: randomUUID(),
    userId,
    name: "家用 ComfyUI",
    kind: "comfyui",
    baseUrl: "http://192.168.1.50:8188",
    apiKeyCiphertext: "v1.ciphertext",
    apiKeyHint: "…9999",
    workflow: { "3": { class_type: "KSampler" } },
    mapping,
    isActive: false,
    createdAt: baseTime,
    updatedAt: baseTime,
    ...patch,
  };
}

function visualProfile(characterId: string, patch: Partial<CharacterVisualProfile> = {}) {
  return {
    characterId,
    appearancePrompt: "银发红瞳",
    style: "anime",
    negativePrompt: "崩坏",
    seedLock: 777,
    providerId: null,
    createdAt: baseTime,
    updatedAt: baseTime,
    ...patch,
  };
}

function referenceImage(characterId: string, patch: Partial<CharacterReferenceImage> = {}) {
  return {
    id: randomUUID(),
    characterId,
    mediaType: "image/png" as const,
    width: 64,
    height: 96,
    sha256: randomUUID().replace(/-/g, ""),
    data: new Uint8Array([1, 2, 3]),
    position: 1,
    createdAt: baseTime,
    ...patch,
  };
}

function mediaAsset(
  ownerId: string,
  characterId: string,
  patch: Partial<MediaAsset> = {},
): MediaAsset {
  return {
    id: randomUUID(),
    ownerId,
    characterId,
    mediaType: "image/png",
    width: 832,
    height: 1216,
    sha256: randomUUID().replace(/-/g, ""),
    data: new Uint8Array([4, 5, 6]),
    providerConfigId: null,
    prompt: "银发少女",
    negativePrompt: "崩坏",
    seed: 123,
    params: { scene: "海边" },
    createdAt: baseTime,
    ...patch,
  };
}

describe("media provider config repository", () => {
  it("creates, lists and finds providers per user", async () => {
    const ownerId = await createUser("owner");
    const otherId = await createUser("other");
    const first = await repositories.mediaProviders.create(
      providerConfig(ownerId, { isActive: true }),
    );
    const second = await repositories.mediaProviders.create(
      providerConfig(ownerId, {
        name: "备用",
        createdAt: new Date(baseTime.getTime() + 1000),
        updatedAt: new Date(baseTime.getTime() + 1000),
      }),
    );
    await repositories.mediaProviders.create(providerConfig(otherId));
    const listed = await repositories.mediaProviders.listByUser(ownerId);
    expect(listed.map((item) => item.id)).toEqual([first.id, second.id]);
    await expect(repositories.mediaProviders.findById(second.id)).resolves.toMatchObject({
      name: "备用",
      workflow: { "3": { class_type: "KSampler" } },
      mapping,
    });
    await expect(repositories.mediaProviders.findActiveByUser(ownerId)).resolves.toMatchObject({
      id: first.id,
    });
  });

  it("updates workflow, mapping and credentials", async () => {
    const ownerId = await createUser("owner");
    const created = await repositories.mediaProviders.create(providerConfig(ownerId));
    const updated = await repositories.mediaProviders.update({
      ...created,
      name: "工作",
      baseUrl: "http://10.0.0.2:8188",
      apiKeyCiphertext: null,
      apiKeyHint: null,
      workflow: { "10": { class_type: "SaveImage" } },
      mapping: { ...mapping, promptNodeId: "10" },
      updatedAt: new Date(baseTime.getTime() + 5000),
    });
    expect(updated).toMatchObject({
      name: "工作",
      baseUrl: "http://10.0.0.2:8188",
      apiKeyCiphertext: null,
      workflow: { "10": { class_type: "SaveImage" } },
      mapping: { promptNodeId: "10" },
    });
  });

  it("enforces unique provider names per user", async () => {
    const ownerId = await createUser("owner");
    await repositories.mediaProviders.create(providerConfig(ownerId));
    await expect(repositories.mediaProviders.create(providerConfig(ownerId))).rejects.toMatchObject(
      { cause: { code: "23505" } },
    );
  });

  it("keeps a single active provider when activating", async () => {
    const ownerId = await createUser("owner");
    const otherId = await createUser("other");
    const first = await repositories.mediaProviders.create(
      providerConfig(ownerId, { isActive: true }),
    );
    const second = await repositories.mediaProviders.create(
      providerConfig(ownerId, { name: "备用" }),
    );
    const foreign = await repositories.mediaProviders.create(providerConfig(otherId));
    await expect(repositories.mediaProviders.activate(ownerId, foreign.id)).resolves.toBeNull();
    const activated = await repositories.mediaProviders.activate(ownerId, second.id);
    expect(activated).toMatchObject({ id: second.id, isActive: true });
    const listed = await repositories.mediaProviders.listByUser(ownerId);
    expect(listed.filter((item) => item.isActive).map((item) => item.id)).toEqual([second.id]);
    expect(listed.find((item) => item.id === first.id)?.isActive).toBe(false);
  });

  it("deletes providers and cascades with the user", async () => {
    const ownerId = await createUser("owner");
    const first = await repositories.mediaProviders.create(providerConfig(ownerId));
    await repositories.mediaProviders.create(providerConfig(ownerId, { name: "备用" }));
    await repositories.mediaProviders.delete(first.id);
    await expect(repositories.mediaProviders.listByUser(ownerId)).resolves.toHaveLength(1);
    await pool.query("delete from users where id = $1", [ownerId]);
    const remaining = await pool.query("select id from media_provider_configs where user_id = $1", [
      ownerId,
    ]);
    expect(remaining.rowCount).toBe(0);
  });
});

describe("character visual profile repository", () => {
  it("inserts and updates a profile while keeping the creation time", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    const created = await repositories.visualProfiles.upsert(visualProfile(characterId));
    expect(created).toMatchObject({
      characterId,
      appearancePrompt: "银发红瞳",
      seedLock: 777,
    });
    const updated = await repositories.visualProfiles.upsert(
      visualProfile(characterId, {
        appearancePrompt: "黑发蓝瞳",
        seedLock: null,
        createdAt: new Date(baseTime.getTime() + 9999),
        updatedAt: new Date(baseTime.getTime() + 5000),
      }),
    );
    expect(updated).toMatchObject({ appearancePrompt: "黑发蓝瞳", seedLock: null });
    expect(updated.createdAt.getTime()).toBe(baseTime.getTime());
    expect(updated.updatedAt.getTime()).toBe(baseTime.getTime() + 5000);
    await expect(repositories.visualProfiles.find(characterId)).resolves.toMatchObject({
      appearancePrompt: "黑发蓝瞳",
    });
  });

  it("clears the provider reference when the provider is deleted", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    const provider = await repositories.mediaProviders.create(providerConfig(ownerId));
    await repositories.visualProfiles.upsert(
      visualProfile(characterId, { providerId: provider.id }),
    );
    await repositories.mediaProviders.delete(provider.id);
    await expect(repositories.visualProfiles.find(characterId)).resolves.toMatchObject({
      providerId: null,
    });
  });

  it("cascades with the character", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    await repositories.visualProfiles.upsert(visualProfile(characterId));
    await pool.query("delete from characters where id = $1", [characterId]);
    await expect(repositories.visualProfiles.find(characterId)).resolves.toBeNull();
  });
});

describe("character reference image repository", () => {
  it("inserts, lists and finds images by position and hash", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    const first = await repositories.referenceImages.insert(
      referenceImage(characterId, { position: 2, sha256: "hash-a", data: new Uint8Array([1]) }),
    );
    const second = await repositories.referenceImages.insert(
      referenceImage(characterId, { position: 1, sha256: "hash-b", data: new Uint8Array([2]) }),
    );
    await expect(repositories.referenceImages.list(characterId)).resolves.toMatchObject([
      { id: second.id, position: 1 },
      { id: first.id, position: 2 },
    ]);
    await expect(repositories.referenceImages.find(characterId, second.id)).resolves.toMatchObject({
      sha256: "hash-b",
      data: new Uint8Array([2]),
    });
    await expect(
      repositories.referenceImages.findBySha(characterId, "hash-a"),
    ).resolves.toMatchObject({ id: first.id });
    await expect(repositories.referenceImages.maxPosition(characterId)).resolves.toBe(2);
  });

  it("enforces unique hashes per character and reports empty positions", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    await repositories.referenceImages.insert(referenceImage(characterId, { sha256: "same" }));
    await expect(
      repositories.referenceImages.insert(
        referenceImage(characterId, { sha256: "same", position: 2 }),
      ),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
    await expect(repositories.referenceImages.maxPosition(characterId)).resolves.toBe(1);
    await expect(repositories.referenceImages.maxPosition(randomUUID())).resolves.toBeNull();
  });

  it("deletes images scoped to the character", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    const image = await repositories.referenceImages.insert(referenceImage(characterId));
    await expect(repositories.referenceImages.delete(randomUUID(), image.id)).resolves.toBe(false);
    await expect(repositories.referenceImages.delete(characterId, image.id)).resolves.toBe(true);
    await expect(repositories.referenceImages.list(characterId)).resolves.toEqual([]);
  });

  it("cascades with the character", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    await repositories.referenceImages.insert(referenceImage(characterId));
    await pool.query("delete from characters where id = $1", [characterId]);
    const rows = await pool.query("select id from character_reference_images");
    expect(rows.rowCount).toBe(0);
  });
});

describe("media asset repository", () => {
  it("inserts, finds and lists assets by character", async () => {
    const ownerId = await createUser("owner");
    const otherId = await createUser("other");
    const characterId = await createCharacter(ownerId);
    const otherCharacterId = await createCharacter(ownerId);
    const provider = await repositories.mediaProviders.create(providerConfig(ownerId));
    const first = await repositories.mediaAssets.insert(
      mediaAsset(ownerId, characterId, {
        providerConfigId: provider.id,
        createdAt: baseTime,
      }),
    );
    const second = await repositories.mediaAssets.insert(
      mediaAsset(ownerId, characterId, {
        seed: 4_294_967_295,
        createdAt: new Date(baseTime.getTime() + 1000),
      }),
    );
    await repositories.mediaAssets.insert(mediaAsset(ownerId, otherCharacterId));
    await repositories.mediaAssets.insert(mediaAsset(otherId, characterId));
    await expect(repositories.mediaAssets.findById(first.id)).resolves.toMatchObject({
      ownerId,
      characterId,
      providerConfigId: provider.id,
      prompt: "银发少女",
      seed: 123,
      data: new Uint8Array([4, 5, 6]),
    });
    const listed = await repositories.mediaAssets.listByCharacter(ownerId, characterId);
    expect(listed.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(listed[0]?.seed).toBe(4_294_967_295);
  });

  it("cascades with the character and clears the provider reference", async () => {
    const ownerId = await createUser("owner");
    const characterId = await createCharacter(ownerId);
    const otherCharacterId = await createCharacter(ownerId);
    const provider = await repositories.mediaProviders.create(providerConfig(ownerId));
    const asset = await repositories.mediaAssets.insert(
      mediaAsset(ownerId, characterId, { providerConfigId: provider.id }),
    );
    const retained = await repositories.mediaAssets.insert(
      mediaAsset(ownerId, otherCharacterId, { providerConfigId: provider.id }),
    );
    await repositories.mediaProviders.delete(provider.id);
    await expect(repositories.mediaAssets.findById(asset.id)).resolves.toMatchObject({
      providerConfigId: null,
    });
    await pool.query("delete from characters where id = $1", [characterId]);
    await expect(repositories.mediaAssets.findById(asset.id)).resolves.toBeNull();
    await expect(repositories.mediaAssets.findById(retained.id)).resolves.not.toBeNull();
  });
});
