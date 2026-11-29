import { createHash } from "node:crypto";
import type { ComfyMapping } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { createSecretCipher } from "./crypto.ts";
import type { MediaProviderConfig } from "./entities.ts";
import { MediaGenerationService } from "./media-generation-service.ts";
import {
  InMemoryRepositories,
  StubImageProcessor,
  StubMediaImageProvider,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";
import type { StubMediaImageProviderOptions } from "./testing/in-memory.ts";

const MATERIAL = "0123456789abcdef0123456789abcdef";

const mapping: ComfyMapping = {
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

const workflow = { "3": { class_type: "KSampler", inputs: {} } };

const core = {
  description: "银发红瞳的少女",
  personality: "说话很轻",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

function createFixture(
  options: {
    providerOptions?: StubMediaImageProviderOptions;
    processorFail?: boolean;
  } = {},
) {
  const repositories = new InMemoryRepositories();
  const provider = new StubMediaImageProvider(options.providerOptions);
  const processor = new StubImageProcessor(
    options.processorFail === true ? { fail: true } : { output: new Uint8Array([7, 7, 7]) },
  );
  const clock = createFixedClock();
  const ids = createSequentialIds("asset");
  const cipher = createSecretCipher(MATERIAL);
  const service = new MediaGenerationService({
    characters: repositories.characters,
    visualProfiles: repositories.visualProfiles,
    mediaProviders: repositories.mediaProviders,
    mediaAssets: repositories.mediaAssets,
    provider,
    cipher,
    processor,
    ids,
    clock,
    randomSeed: () => 424242,
  });
  return { repositories, provider, processor, clock, ids, cipher, service };
}

async function addCharacter(
  repositories: InMemoryRepositories,
  ownerId = "user-1",
  characterId = "character-1",
) {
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

async function addProvider(
  repositories: InMemoryRepositories,
  cipher: ReturnType<typeof createSecretCipher>,
  patch: Partial<MediaProviderConfig> = {},
): Promise<MediaProviderConfig> {
  const now = new Date("2026-11-20T00:00:00.000Z");
  return repositories.mediaProviders.create({
    id: "provider-1",
    userId: "user-1",
    name: "家用 ComfyUI",
    kind: "comfyui",
    baseUrl: "http://192.168.1.50:8188",
    apiKeyCiphertext: cipher.encrypt("comfy-token-9999"),
    apiKeyHint: "…9999",
    workflow,
    mapping,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...patch,
  });
}

describe("MediaGenerationService", () => {
  it("requires an active media provider", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    await expect(
      service.generateImage("user-1", "character-1", { kind: "image" }),
    ).rejects.toMatchObject({ code: "media_not_configured" });
  });

  it("generates an image with the active provider and stores the asset", async () => {
    const { repositories, provider, service, cipher, clock } = createFixture();
    await addCharacter(repositories);
    await addProvider(repositories, cipher);
    const generated = await service.generateImage("user-1", "character-1", {
      kind: "image",
      scene: "海边的傍晚",
      style: "anime",
    });
    const request = provider.generateInputs[0];
    expect(request).toMatchObject({
      baseUrl: "http://192.168.1.50:8188",
      apiKey: "comfy-token-9999",
      prompt: "银发红瞳的少女，说话很轻，anime，场景：海边的傍晚",
      negativePrompt: "",
      seed: 424242,
      width: 832,
      height: 1216,
      timeoutMs: 120_000,
      workflow,
      mapping,
    });
    const processedData = new Uint8Array([7, 7, 7]);
    expect(generated).toEqual({
      id: "asset-1",
      characterId: "character-1",
      mediaType: "image/png",
      width: 64,
      height: 96,
      sha256: createHash("sha256").update(processedData).digest("hex"),
      createdAt: clock.now().toISOString(),
    });
    const asset = repositories.mediaAssets.items[0];
    expect(asset).toMatchObject({
      id: "asset-1",
      ownerId: "user-1",
      characterId: "character-1",
      providerConfigId: "provider-1",
      prompt: "银发红瞳的少女，说话很轻，anime，场景：海边的傍晚",
      negativePrompt: "",
      seed: 424242,
      params: { scene: "海边的傍晚", style: "anime", provider: "provider-1", seed: 424242 },
    });
    expect(asset?.data).toEqual(processedData);
  });

  it("uses the visual profile appearance, style, negative prompt and seed lock", async () => {
    const { repositories, provider, service, cipher } = createFixture();
    await addCharacter(repositories);
    await addProvider(repositories, cipher);
    await repositories.visualProfiles.upsert({
      characterId: "character-1",
      appearancePrompt: "银发红瞳，白色连衣裙",
      style: "soft light",
      negativePrompt: "崩坏，多手",
      seedLock: 777,
      providerId: null,
      createdAt: new Date("2026-11-20T00:00:00.000Z"),
      updatedAt: new Date("2026-11-20T00:00:00.000Z"),
    });
    await service.generateImage("user-1", "character-1", {
      kind: "image",
      scene: "教室",
      style: "film",
    });
    expect(provider.generateInputs[0]).toMatchObject({
      prompt: "银发红瞳，白色连衣裙，soft light，film，场景：教室",
      negativePrompt: "崩坏，多手",
      seed: 777,
    });
  });

  it("prefers the provider bound to the visual profile over the active provider", async () => {
    const { repositories, provider, service, cipher } = createFixture();
    await addCharacter(repositories);
    await addProvider(repositories, cipher);
    await addProvider(repositories, cipher, {
      id: "provider-2",
      name: "角色专用",
      baseUrl: "http://127.0.0.1:8188",
      isActive: false,
    });
    await repositories.visualProfiles.upsert({
      characterId: "character-1",
      appearancePrompt: "",
      style: "",
      negativePrompt: "",
      seedLock: null,
      providerId: "provider-2",
      createdAt: new Date("2026-11-20T00:00:00.000Z"),
      updatedAt: new Date("2026-11-20T00:00:00.000Z"),
    });
    const generated = await service.generateImage("user-1", "character-1", { kind: "image" });
    expect(provider.generateInputs[0]?.baseUrl).toBe("http://127.0.0.1:8188");
    expect(repositories.mediaAssets.items[0]?.providerConfigId).toBe("provider-2");
    expect(generated.characterId).toBe("character-1");
  });

  it("reports a missing provider referenced by the visual profile", async () => {
    const { repositories, service } = createFixture();
    await addCharacter(repositories);
    await repositories.visualProfiles.upsert({
      characterId: "character-1",
      appearancePrompt: "",
      style: "",
      negativePrompt: "",
      seedLock: null,
      providerId: "missing-provider",
      createdAt: new Date("2026-11-20T00:00:00.000Z"),
      updatedAt: new Date("2026-11-20T00:00:00.000Z"),
    });
    await expect(
      service.generateImage("user-1", "character-1", { kind: "image" }),
    ).rejects.toMatchObject({ code: "media_provider_missing" });
  });

  it("requires the provider workflow", async () => {
    const { repositories, service, cipher } = createFixture();
    await addCharacter(repositories);
    await addProvider(repositories, cipher, { workflow: {} });
    await expect(
      service.generateImage("user-1", "character-1", { kind: "image" }),
    ).rejects.toMatchObject({ code: "media_not_configured" });
  });

  it("maps provider failures to media generation errors", async () => {
    const { repositories, service, cipher } = createFixture({
      providerOptions: {
        generate: async () => {
          throw new Error("ComfyUI 鉴权失败，请检查 Bearer Token");
        },
      },
    });
    await addCharacter(repositories);
    await addProvider(repositories, cipher);
    const failure = await service.generateImage("user-1", "character-1", { kind: "image" }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "media_generation_failed" });
    expect((failure as Error).message).toContain("鉴权失败");
    expect(repositories.mediaAssets.items).toEqual([]);
  });

  it("rejects generated bytes that the image processor cannot handle", async () => {
    const { repositories, service, cipher } = createFixture({ processorFail: true });
    await addCharacter(repositories);
    await addProvider(repositories, cipher);
    await expect(
      service.generateImage("user-1", "character-1", { kind: "image" }),
    ).rejects.toMatchObject({ code: "media_generation_failed" });
  });

  it("hides characters owned by other users", async () => {
    const { repositories, service, cipher } = createFixture();
    await addCharacter(repositories);
    await addProvider(repositories, cipher);
    await expect(
      service.generateImage("user-2", "character-1", { kind: "image" }),
    ).rejects.toMatchObject({ code: "character_not_found" });
  });

  it("returns generated images only to their owner", async () => {
    const { repositories, service, cipher } = createFixture();
    await addCharacter(repositories);
    await addProvider(repositories, cipher);
    await service.generateImage("user-1", "character-1", { kind: "image" });
    await expect(service.getImage("user-1", "asset-1")).resolves.toMatchObject({
      id: "asset-1",
    });
    await expect(service.getImage("user-2", "asset-1")).resolves.toBeNull();
    await expect(service.getImage("user-1", "missing")).resolves.toBeNull();
  });
});
