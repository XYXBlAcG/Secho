import {
  IMAGE_MAX_BYTES,
  imageMediaTypeSchema,
  updateCharacterVisualProfileInputSchema,
  type CharacterVisualProfileDto,
  type UpdateCharacterVisualProfileInput,
} from "@secho/contracts";

export const REFERENCE_IMAGE_MAX_COUNT = 8;
export const REFERENCE_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";
export const VISUAL_PROFILE_APPEARANCE_MAX_LENGTH = 4000;
export const VISUAL_PROFILE_STYLE_MAX_LENGTH = 2000;
export const VISUAL_PROFILE_NEGATIVE_MAX_LENGTH = 4000;
export const MAX_MEDIA_SEED = 4_294_967_295;
export const SEED_LOCK_INVALID_MESSAGE = "种子必须是 0 到 4294967295 的整数";

export interface VisualProfileFormValues {
  appearancePrompt: string;
  style: string;
  negativePrompt: string;
  seedLock: string;
  providerId: string;
}

export const EMPTY_VISUAL_PROFILE_FORM: VisualProfileFormValues = {
  appearancePrompt: "",
  style: "",
  negativePrompt: "",
  seedLock: "",
  providerId: "",
};

export function visualProfileFormFromDto(
  profile: Pick<
    CharacterVisualProfileDto,
    "appearancePrompt" | "style" | "negativePrompt" | "seedLock" | "providerId"
  >,
): VisualProfileFormValues {
  return {
    appearancePrompt: profile.appearancePrompt,
    style: profile.style,
    negativePrompt: profile.negativePrompt,
    seedLock: profile.seedLock === null ? "" : String(profile.seedLock),
    providerId: profile.providerId ?? "",
  };
}

export function validateSeedLock(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0) return null;
  if (!/^\d+$/.test(value)) return SEED_LOCK_INVALID_MESSAGE;
  if (Number(value) > MAX_MEDIA_SEED) return SEED_LOCK_INVALID_MESSAGE;
  return null;
}

export function isVisualProfileFormDirty(
  values: VisualProfileFormValues,
  profile: Pick<
    CharacterVisualProfileDto,
    "appearancePrompt" | "style" | "negativePrompt" | "seedLock" | "providerId"
  >,
): boolean {
  const saved = visualProfileFormFromDto(profile);
  return (
    values.appearancePrompt.trim() !== saved.appearancePrompt.trim() ||
    values.style.trim() !== saved.style.trim() ||
    values.negativePrompt.trim() !== saved.negativePrompt.trim() ||
    values.seedLock.trim() !== saved.seedLock.trim() ||
    values.providerId !== saved.providerId
  );
}

export type VisualProfileBuildResult =
  { ok: true; input: UpdateCharacterVisualProfileInput } | { ok: false; error: string };

export function buildUpdateVisualProfileInput(
  values: VisualProfileFormValues,
): VisualProfileBuildResult {
  if (values.appearancePrompt.trim().length > VISUAL_PROFILE_APPEARANCE_MAX_LENGTH)
    return {
      ok: false,
      error: `外观 Prompt 不能超过 ${VISUAL_PROFILE_APPEARANCE_MAX_LENGTH} 字`,
    };
  if (values.style.trim().length > VISUAL_PROFILE_STYLE_MAX_LENGTH)
    return { ok: false, error: `风格不能超过 ${VISUAL_PROFILE_STYLE_MAX_LENGTH} 字` };
  if (values.negativePrompt.trim().length > VISUAL_PROFILE_NEGATIVE_MAX_LENGTH)
    return {
      ok: false,
      error: `负向 Prompt 不能超过 ${VISUAL_PROFILE_NEGATIVE_MAX_LENGTH} 字`,
    };
  const seedError = validateSeedLock(values.seedLock);
  if (seedError !== null) return { ok: false, error: seedError };
  const parsed = updateCharacterVisualProfileInputSchema.safeParse({
    appearancePrompt: values.appearancePrompt,
    style: values.style,
    negativePrompt: values.negativePrompt,
    seedLock: values.seedLock.trim().length === 0 ? null : Number(values.seedLock.trim()),
    providerId: values.providerId.length === 0 ? null : values.providerId,
  });
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "视觉档案格式不正确" };
  return { ok: true, input: parsed.data };
}

export function referenceImagePath(characterId: string, imageId: string): string {
  return `/api/characters/${encodeURIComponent(characterId)}/reference-images/${encodeURIComponent(imageId)}`;
}

export interface PickedImageFile {
  type: string;
  size: number;
}

export function validateReferenceImageFile(
  file: PickedImageFile,
  uploadedCount: number,
): string | null {
  if (uploadedCount >= REFERENCE_IMAGE_MAX_COUNT)
    return `参考图最多 ${REFERENCE_IMAGE_MAX_COUNT} 张`;
  if (!imageMediaTypeSchema.safeParse(file.type).success) return "请选择 JPEG、PNG 或 WebP 图片";
  if (file.size <= 0) return "图片不能为空";
  if (file.size > IMAGE_MAX_BYTES) return "参考图不能超过 10MB";
  return null;
}
