import { createHash } from "node:crypto";
import { IMAGE_MAX_BYTES } from "@secho/contracts";
import type {
  CharacterVisualProfileDto,
  ReferenceImageDto,
  UpdateCharacterVisualProfileInput,
} from "@secho/contracts";
import { toCharacterVisualProfileDto, toReferenceImageDto } from "./dto.ts";
import type { CharacterReferenceImage, CharacterVisualProfile } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";
import type {
  CharacterReferenceImageRepository,
  CharacterRepository,
  CharacterVisualProfileRepository,
  Clock,
  IdGenerator,
  ImageProcessor,
  MediaProviderConfigRepository,
} from "./ports.ts";

export const CHARACTER_REFERENCE_IMAGE_LIMIT = 8;

export interface CharacterVisualProfileServiceDependencies {
  characters: CharacterRepository;
  visualProfiles: CharacterVisualProfileRepository;
  referenceImages: CharacterReferenceImageRepository;
  mediaProviders: MediaProviderConfigRepository;
  processor: ImageProcessor;
  ids: IdGenerator;
  clock: Clock;
}

export class CharacterVisualProfileService {
  private readonly deps: CharacterVisualProfileServiceDependencies;

  constructor(deps: CharacterVisualProfileServiceDependencies) {
    this.deps = deps;
  }

  async get(ownerId: string, characterId: string): Promise<CharacterVisualProfileDto> {
    await this.requireCharacter(ownerId, characterId);
    return toCharacterVisualProfileDto(
      await this.deps.visualProfiles.find(characterId),
      characterId,
    );
  }

  async update(
    ownerId: string,
    characterId: string,
    input: UpdateCharacterVisualProfileInput,
  ): Promise<CharacterVisualProfileDto> {
    await this.requireCharacter(ownerId, characterId);
    if (input.providerId !== undefined && input.providerId !== null) {
      const provider = await this.deps.mediaProviders.findById(input.providerId);
      if (provider === null || provider.userId !== ownerId)
        throw new LlmSettingsError("invalid_settings", "媒体 Provider 不存在");
    }
    const existing = await this.deps.visualProfiles.find(characterId);
    const now = this.deps.clock.now();
    const profile: CharacterVisualProfile = {
      characterId,
      appearancePrompt:
        input.appearancePrompt === undefined
          ? (existing?.appearancePrompt ?? "")
          : input.appearancePrompt,
      style: input.style === undefined ? (existing?.style ?? "") : input.style,
      negativePrompt:
        input.negativePrompt === undefined
          ? (existing?.negativePrompt ?? "")
          : input.negativePrompt,
      seedLock: input.seedLock === undefined ? (existing?.seedLock ?? null) : input.seedLock,
      providerId:
        input.providerId === undefined ? (existing?.providerId ?? null) : input.providerId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    return toCharacterVisualProfileDto(await this.deps.visualProfiles.upsert(profile), characterId);
  }

  async listReferenceImages(ownerId: string, characterId: string): Promise<ReferenceImageDto[]> {
    await this.requireCharacter(ownerId, characterId);
    const images = await this.deps.referenceImages.list(characterId);
    return images.map(toReferenceImageDto);
  }

  async uploadReferenceImage(
    ownerId: string,
    characterId: string,
    bytes: Uint8Array,
  ): Promise<ReferenceImageDto> {
    await this.requireCharacter(ownerId, characterId);
    if (bytes.byteLength === 0 || bytes.byteLength > IMAGE_MAX_BYTES)
      throw new ChatServiceError("invalid_input", "参考图不能超过10MB");
    const processed = await this.deps.processor.process(bytes);
    const sha256 = createHash("sha256").update(processed.data).digest("hex");
    const duplicate = await this.deps.referenceImages.findBySha(characterId, sha256);
    if (duplicate !== null) return toReferenceImageDto(duplicate);
    const existing = await this.deps.referenceImages.list(characterId);
    if (existing.length >= CHARACTER_REFERENCE_IMAGE_LIMIT)
      throw new ChatServiceError(
        "invalid_input",
        `参考图最多 ${CHARACTER_REFERENCE_IMAGE_LIMIT} 张`,
      );
    const maxPosition = await this.deps.referenceImages.maxPosition(characterId);
    const image: CharacterReferenceImage = {
      id: this.deps.ids.next(),
      characterId,
      mediaType: processed.mediaType,
      width: processed.width,
      height: processed.height,
      sha256,
      data: processed.data,
      position: (maxPosition ?? 0) + 1,
      createdAt: this.deps.clock.now(),
    };
    return toReferenceImageDto(await this.deps.referenceImages.insert(image));
  }

  async getReferenceImage(
    ownerId: string,
    characterId: string,
    imageId: string,
  ): Promise<CharacterReferenceImage | null> {
    await this.requireCharacter(ownerId, characterId);
    return this.deps.referenceImages.find(characterId, imageId);
  }

  async deleteReferenceImage(ownerId: string, characterId: string, imageId: string): Promise<void> {
    await this.requireCharacter(ownerId, characterId);
    const deleted = await this.deps.referenceImages.delete(characterId, imageId);
    if (!deleted) throw new ChatServiceError("reference_image_not_found", "参考图不存在");
  }

  private async requireCharacter(ownerId: string, characterId: string): Promise<void> {
    const character = await this.deps.characters.findById(characterId);
    if (character === null || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
  }
}
