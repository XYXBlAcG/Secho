import { z } from "zod";
import { imageMediaTypeSchema } from "./chat-capabilities.ts";

export const mediaProviderKindSchema = z.enum(["comfyui"]);
export type MediaProviderKind = z.infer<typeof mediaProviderKindSchema>;

export const comfyMappingSchema = z.object({
  promptNodeId: z.string().trim().min(1).max(120),
  promptInput: z.string().trim().min(1).max(120),
  negativeNodeId: z.string().trim().min(1).max(120),
  negativeInput: z.string().trim().min(1).max(120),
  seedNodeId: z.string().trim().min(1).max(120),
  seedInput: z.string().trim().min(1).max(120),
  widthNodeId: z.string().trim().min(1).max(120),
  widthInput: z.string().trim().min(1).max(120),
  heightNodeId: z.string().trim().min(1).max(120),
  heightInput: z.string().trim().min(1).max(120),
});
export type ComfyMapping = z.infer<typeof comfyMappingSchema>;

export const mediaWorkflowSchema = z.record(z.string(), z.unknown());

export const mediaProviderConfigNameSchema = z.string().trim().min(1, "填写配置名称").max(60);
export const mediaProviderConfigBaseUrlSchema = z.string().trim().min(1, "填写 Base URL").max(500);
export const mediaProviderConfigApiKeySchema = z.string().trim().min(1).max(4096);

export const mediaProviderConfigSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: mediaProviderKindSchema,
  baseUrl: z.string(),
  hasApiKey: z.boolean(),
  apiKeyHint: z.string().nullable(),
  isActive: z.boolean(),
  workflow: mediaWorkflowSchema,
  mapping: comfyMappingSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MediaProviderConfigDto = z.infer<typeof mediaProviderConfigSchema>;

export const mediaProviderConfigListSchema = z.array(mediaProviderConfigSchema);
export type MediaProviderConfigListDto = z.infer<typeof mediaProviderConfigListSchema>;

export const createMediaProviderConfigInputSchema = z.object({
  name: mediaProviderConfigNameSchema,
  baseUrl: mediaProviderConfigBaseUrlSchema,
  apiKey: mediaProviderConfigApiKeySchema.optional(),
  workflow: mediaWorkflowSchema.optional(),
  mapping: comfyMappingSchema,
});
export type CreateMediaProviderConfigInput = z.infer<typeof createMediaProviderConfigInputSchema>;

export const updateMediaProviderConfigInputSchema = z.object({
  name: mediaProviderConfigNameSchema.optional(),
  baseUrl: mediaProviderConfigBaseUrlSchema.optional(),
  apiKey: mediaProviderConfigApiKeySchema.nullable().optional(),
  workflow: mediaWorkflowSchema.optional(),
  mapping: comfyMappingSchema.optional(),
});
export type UpdateMediaProviderConfigInput = z.infer<typeof updateMediaProviderConfigInputSchema>;

export const mediaProviderTestResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
});
export type MediaProviderTestResultDto = z.infer<typeof mediaProviderTestResultSchema>;

export const characterVisualProfileSchema = z.object({
  characterId: z.uuid(),
  appearancePrompt: z.string(),
  style: z.string(),
  negativePrompt: z.string(),
  seedLock: z.number().int().min(0).max(4294967295).nullable(),
  providerId: z.uuid().nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type CharacterVisualProfileDto = z.infer<typeof characterVisualProfileSchema>;

export const updateCharacterVisualProfileInputSchema = z.object({
  appearancePrompt: z.string().trim().max(4000).optional(),
  style: z.string().trim().max(2000).optional(),
  negativePrompt: z.string().trim().max(4000).optional(),
  seedLock: z.number().int().min(0).max(4294967295).nullable().optional(),
  providerId: z.uuid().nullable().optional(),
});
export type UpdateCharacterVisualProfileInput = z.infer<
  typeof updateCharacterVisualProfileInputSchema
>;

export const referenceImageSchema = z.object({
  id: z.uuid(),
  mediaType: imageMediaTypeSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string(),
});
export type ReferenceImageDto = z.infer<typeof referenceImageSchema>;

export const referenceImageListSchema = z.array(referenceImageSchema);
export type ReferenceImageListDto = z.infer<typeof referenceImageListSchema>;

export const generatedImageSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  mediaType: imageMediaTypeSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string(),
  createdAt: z.iso.datetime(),
});
export type GeneratedImageDto = z.infer<typeof generatedImageSchema>;

export const generateImageInputSchema = z.object({
  scene: z.string().trim().max(500).optional(),
  style: z.string().trim().max(200).optional(),
  kind: z.literal("image").default("image"),
});
export type GenerateImageInput = z.infer<typeof generateImageInputSchema>;

export const generateMediaMessageInputSchema = z.object({
  scene: z.string().trim().max(300).optional(),
  style: z.string().trim().max(200).optional(),
});
export type GenerateMediaMessageInput = z.infer<typeof generateMediaMessageInputSchema>;

export const generateImageToolInputSchema = z.object({
  scene: z.string().trim().min(1).max(300),
});
export type GenerateImageToolInput = z.infer<typeof generateImageToolInputSchema>;
