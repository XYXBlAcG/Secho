import { createHash } from "node:crypto";
import { IMAGE_MAX_BYTES } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { CharacterVisualProfileService } from "./character-visual-profile-service.ts";
import type { CharacterRecord } from "./entities.ts";
import {
  InMemoryRepositories,
  StubImageProcessor,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const core = {
  description: "银发红瞳的少女，穿白色连衣裙。",
  personality: "安静，说话很轻。",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

function createFixture() {
  const repositories = new InMemoryRepositories();
  const processor = new StubImageProcessor();
  const clock = createFixedClock();
  const ids = createSequentialIds("reference");
  const service = new CharacterVisualProfileService({
    characters: repositories.characters,
    visualProfiles: repositories.visualProfiles,
    referenceImages: repositories.referenceImages,
    mediaProviders: repositories.mediaProviders,
    processor,
    ids,
    clock,
  });
  return { repositories, processor, clock, ids, service };
}

async function addCharacter(
  repositories: InMemoryRepositories,
  ownerId = "user-1",
  characterId = "character-1",
): Promise<CharacterRecord> {
  return repositories.characters.createWithVersion({
    id: characterId,
    ownerId,
    name: "小满",
    nickname: null,
    personaFrozen: false,
    versionId: `${characterId}-version-1`,
    core,
    profile: null,
    attributeWeights: {},
    sourceCard: {},
    loreEntries: [],
    createdAt: new Date("2026-11-20T00:00:00.000Z"),
  });
}

async function addProvider(repositories: InMemoryRepositories, ownerId = "user-1") {
  const now = new Date("2026-11-20T00:00:00.000Z");
  return repositories.mediaProviders.create({
    id: "provider-1",
    userId: ownerId,
    name: "家用 ComfyUI",
    kind: "comfyui",
    baseUrl: "http://192.168.1.50:8188",
    apiKeyCiphertext: null,
    apiKeyHint: null,
    workflow: { "3": {} },
    mapping: {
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
    },
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
}

describe("CharacterVisualProfileService", () => {
  it("returns empty defaults for a character without a profile", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    await expect(service.get("user-1", "character-1")).resolves.toEqual({
      characterId: "character-1",
      appearancePrompt: "",
      style: "",
      negativePrompt: "",
      seedLock: null,
      providerId: null,
      updatedAt: null,
    });
  });

  it("updates profile fields and keeps unspecified values", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    const provider = await addProvider(repositories);
    const updated = await service.update("user-1", "character-1", {
      appearancePrompt: "银发红瞳，白色连衣裙",
      style: "anime",
      negativePrompt: "崩坏，多手",
      seedLock: 12345,
      providerId: provider.id,
    });
    expect(updated).toMatchObject({
      appearancePrompt: "银发红瞳，白色连衣裙",
      style: "anime",
      negativePrompt: "崩坏，多手",
      seedLock: 12345,
      providerId: provider.id,
    });
    const kept = await service.update("user-1", "character-1", { style: "soft light" });
    expect(kept).toMatchObject({
      appearancePrompt: "银发红瞳，白色连衣裙",
      style: "soft light",
      negativePrompt: "崩坏，多手",
      seedLock: 12345,
      providerId: provider.id,
    });
    const cleared = await service.update("user-1", "character-1", {
      seedLock: null,
      providerId: null,
    });
    expect(cleared).toMatchObject({ seedLock: null, providerId: null });
  });

  it("rejects unknown providers and providers of other users", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    await addProvider(repositories, "user-2");
    await expect(
      service.update("user-1", "character-1", { providerId: "provider-1" }),
    ).rejects.toMatchObject({ code: "invalid_settings" });
    await expect(
      service.update("user-1", "character-1", {
        providerId: "00000000-0000-4000-8000-000000000000",
      }),
    ).rejects.toMatchObject({ code: "invalid_settings" });
  });

  it("hides characters owned by other users", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    await expect(service.get("user-2", "character-1")).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(service.update("user-2", "character-1", { style: "anime" })).rejects.toMatchObject(
      { code: "character_not_found" },
    );
    await expect(
      service.uploadReferenceImage("user-2", "character-1", new Uint8Array([1])),
    ).rejects.toMatchObject({ code: "character_not_found" });
  });

  it("processes uploaded reference images and stores the processed data", async () => {
    const { repositories } = createFixture();
    await addCharacter(repositories);
    const processor = new StubImageProcessor({ output: new Uint8Array([9, 8, 7]) });
    const service = new CharacterVisualProfileService({
      characters: repositories.characters,
      visualProfiles: repositories.visualProfiles,
      referenceImages: repositories.referenceImages,
      mediaProviders: repositories.mediaProviders,
      processor,
      ids: createSequentialIds("reference"),
      clock: createFixedClock(),
    });
    const dto = await service.uploadReferenceImage(
      "user-1",
      "character-1",
      new Uint8Array([1, 2, 3]),
    );
    expect(processor.inputs[0]).toEqual(new Uint8Array([1, 2, 3]));
    expect(dto).toMatchObject({ mediaType: "image/png", width: 64, height: 96 });
    expect(dto.sha256).toBe(
      createHash("sha256")
        .update(new Uint8Array([9, 8, 7]))
        .digest("hex"),
    );
    const stored = repositories.referenceImages.items[0];
    expect(stored?.data).toEqual(new Uint8Array([9, 8, 7]));
    expect(stored?.position).toBe(1);
  });

  it("dedupes reference images by sha and increments positions", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    const first = await service.uploadReferenceImage("user-1", "character-1", new Uint8Array([1]));
    const duplicate = await service.uploadReferenceImage(
      "user-1",
      "character-1",
      new Uint8Array([1]),
    );
    expect(duplicate.id).toBe(first.id);
    expect(repositories.referenceImages.items).toHaveLength(1);
    const second = await service.uploadReferenceImage("user-1", "character-1", new Uint8Array([2]));
    expect(second.id).not.toBe(first.id);
    const listed = await service.listReferenceImages("user-1", "character-1");
    expect(listed.map((item) => item.id)).toEqual([first.id, second.id]);
    expect(repositories.referenceImages.items.map((item) => item.position)).toEqual([1, 2]);
  });

  it("limits reference images to eight per character", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    for (let index = 0; index < 8; index += 1)
      await service.uploadReferenceImage("user-1", "character-1", new Uint8Array([index + 1]));
    await expect(
      service.uploadReferenceImage("user-1", "character-1", new Uint8Array([99])),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("rejects empty and oversized uploads", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    await expect(
      service.uploadReferenceImage("user-1", "character-1", new Uint8Array()),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      service.uploadReferenceImage("user-1", "character-1", new Uint8Array(IMAGE_MAX_BYTES + 1)),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("reads, lists and deletes reference images", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    const uploaded = await service.uploadReferenceImage(
      "user-1",
      "character-1",
      new Uint8Array([1]),
    );
    await expect(
      service.getReferenceImage("user-1", "character-1", uploaded.id),
    ).resolves.toMatchObject({ id: uploaded.id });
    await expect(
      service.getReferenceImage("user-2", "character-1", uploaded.id),
    ).rejects.toMatchObject({ code: "character_not_found" });
    await expect(
      service.deleteReferenceImage("user-1", "character-1", uploaded.id),
    ).resolves.toBeUndefined();
    await expect(service.listReferenceImages("user-1", "character-1")).resolves.toEqual([]);
    await expect(
      service.deleteReferenceImage("user-1", "character-1", uploaded.id),
    ).rejects.toMatchObject({ code: "reference_image_not_found" });
  });
});
