import { createHash, randomInt } from "node:crypto";
import type { GeneratedImageDto, GenerateImageInput } from "@secho/contracts";
import { SecretDecryptionError } from "./crypto.ts";
import type { SecretCipher } from "./crypto.ts";
import { toGeneratedImageDto } from "./dto.ts";
import type {
  CharacterRecord,
  CharacterVisualProfile,
  MediaAsset,
  MediaProviderConfig,
  ProcessedImage,
} from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type {
  CharacterRepository,
  CharacterVisualProfileRepository,
  Clock,
  IdGenerator,
  ImageProcessor,
  MediaAssetRepository,
  MediaImageProvider,
  MediaProviderConfigRepository,
} from "./ports.ts";

export const DEFAULT_MEDIA_IMAGE_WIDTH = 832;
export const DEFAULT_MEDIA_IMAGE_HEIGHT = 1216;
export const MEDIA_GENERATION_TIMEOUT_MS = 120_000;

const APPEARANCE_DESCRIPTION_CHARS = 400;
const APPEARANCE_PERSONALITY_CHARS = 200;
const MAX_SEED = 4_294_967_295;

export interface MediaGenerationServiceDependencies {
  characters: CharacterRepository;
  visualProfiles: CharacterVisualProfileRepository;
  mediaProviders: MediaProviderConfigRepository;
  mediaAssets: MediaAssetRepository;
  provider: MediaImageProvider;
  cipher: SecretCipher;
  processor: ImageProcessor;
  ids: IdGenerator;
  clock: Clock;
  randomSeed?: () => number;
}

export class MediaGenerationService {
  private readonly deps: MediaGenerationServiceDependencies;
  private readonly randomSeed: () => number;

  constructor(deps: MediaGenerationServiceDependencies) {
    this.deps = deps;
    this.randomSeed = deps.randomSeed ?? (() => randomInt(0, MAX_SEED + 1));
  }

  async generateImage(
    ownerId: string,
    characterId: string,
    input: GenerateImageInput,
  ): Promise<GeneratedImageDto> {
    const character = await this.deps.characters.findById(characterId);
    if (character === null || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const profile = await this.deps.visualProfiles.find(characterId);
    const provider = await this.resolveProvider(ownerId, profile);
    if (Object.keys(provider.workflow).length === 0)
      throw new ChatServiceError("media_not_configured", "媒体 Provider 未配置工作流");
    const prompt = compileImagePrompt(character, profile, input);
    const negativePrompt = profile?.negativePrompt.trim() ?? "";
    const seed = profile?.seedLock ?? this.randomSeed();
    const width = DEFAULT_MEDIA_IMAGE_WIDTH;
    const height = DEFAULT_MEDIA_IMAGE_HEIGHT;
    const rendered = await this.renderImage(provider, {
      prompt,
      negativePrompt,
      seed,
      width,
      height,
    });
    const processed = rendered.processed;
    const asset: MediaAsset = {
      id: this.deps.ids.next(),
      ownerId,
      characterId,
      mediaType: processed.mediaType,
      width: processed.width,
      height: processed.height,
      sha256: createHash("sha256").update(processed.data).digest("hex"),
      data: processed.data,
      providerConfigId: provider.id,
      prompt,
      negativePrompt,
      seed: rendered.seed,
      params: {
        scene: input.scene ?? null,
        style: input.style ?? null,
        provider: provider.id,
        seed: rendered.seed,
      },
      createdAt: this.deps.clock.now(),
    };
    return toGeneratedImageDto(await this.deps.mediaAssets.insert(asset));
  }

  private async renderImage(
    provider: MediaProviderConfig,
    input: {
      prompt: string;
      negativePrompt: string;
      seed: number;
      width: number;
      height: number;
    },
  ): Promise<{ processed: ProcessedImage; seed: number }> {
    try {
      const generated = await this.deps.provider.generate({
        workflow: provider.workflow,
        mapping: provider.mapping,
        baseUrl: provider.baseUrl,
        apiKey: this.decryptApiKey(provider),
        prompt: input.prompt,
        negativePrompt: input.negativePrompt,
        seed: input.seed,
        width: input.width,
        height: input.height,
        timeoutMs: MEDIA_GENERATION_TIMEOUT_MS,
      });
      return {
        processed: await this.deps.processor.process(generated.bytes),
        seed: generated.seed,
      };
    } catch (error) {
      throw new ChatServiceError("media_generation_failed", generationFailureMessage(error));
    }
  }

  async getImage(ownerId: string, assetId: string): Promise<MediaAsset | null> {
    const asset = await this.deps.mediaAssets.findById(assetId);
    if (asset === null || asset.ownerId !== ownerId) return null;
    return asset;
  }

  private async resolveProvider(
    ownerId: string,
    profile: CharacterVisualProfile | null,
  ): Promise<MediaProviderConfig> {
    if (profile !== null && profile.providerId !== null) {
      const bound = await this.deps.mediaProviders.findById(profile.providerId);
      if (bound === null || bound.userId !== ownerId)
        throw new ChatServiceError(
          "media_provider_missing",
          "角色视觉档案绑定的媒体 Provider 不存在",
        );
      return bound;
    }
    const active = await this.deps.mediaProviders.findActiveByUser(ownerId);
    if (active === null) throw new ChatServiceError("media_not_configured", "未配置媒体 Provider");
    return active;
  }

  private decryptApiKey(provider: MediaProviderConfig): string | null {
    if (provider.apiKeyCiphertext === null) return null;
    try {
      return this.deps.cipher.decrypt(provider.apiKeyCiphertext);
    } catch (error) {
      if (error instanceof SecretDecryptionError)
        throw new ChatServiceError(
          "media_generation_failed",
          "媒体 Provider 密钥无法解密，请重新保存 API Key",
        );
      throw error;
    }
  }
}

export function compileImagePrompt(
  character: CharacterRecord,
  profile: CharacterVisualProfile | null,
  input: GenerateImageInput,
): string {
  const appearance = compileAppearance(character, profile);
  const style = [profile?.style.trim() ?? "", input.style?.trim() ?? ""]
    .filter((part) => part.length > 0)
    .join("，");
  const scene = input.scene?.trim() ?? "";
  const parts = [appearance, style, scene.length > 0 ? `场景：${scene}` : ""];
  return parts.filter((part) => part.length > 0).join("，");
}

function compileAppearance(
  character: CharacterRecord,
  profile: CharacterVisualProfile | null,
): string {
  const configured = profile?.appearancePrompt.trim() ?? "";
  if (configured.length > 0) return configured;
  const core = character.currentVersion.core;
  return [
    core.description.slice(0, APPEARANCE_DESCRIPTION_CHARS).trim(),
    core.personality.slice(0, APPEARANCE_PERSONALITY_CHARS).trim(),
  ]
    .filter((part) => part.length > 0)
    .join("，");
}

function generationFailureMessage(error: unknown): string {
  if (!(error instanceof Error) || error.message.trim().length === 0)
    return "图片生成失败，请稍后重试";
  if (error instanceof ChatServiceError) return error.message;
  return `图片生成失败：${error.message.trim().slice(0, 200)}`;
}
