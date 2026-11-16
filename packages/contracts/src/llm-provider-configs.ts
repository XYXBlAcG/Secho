import { z } from "zod";
import { llmProviderOptionSchema } from "./llm-settings.ts";

export const llmProviderConfigNameSchema = z.string().trim().min(1, "填写配置名称").max(60);
export const llmProviderConfigModelSchema = z.string().trim().min(1, "填写模型名称").max(120);
export const llmProviderConfigBaseUrlSchema = z.string().trim().max(500);
export const llmProviderConfigApiKeySchema = z.string().trim().min(1).max(4096);

export const llmProviderConfigSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  provider: llmProviderOptionSchema,
  baseUrl: z.string().nullable(),
  model: z.string(),
  hasApiKey: z.boolean(),
  apiKeyHint: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type LlmProviderConfigDto = z.infer<typeof llmProviderConfigSchema>;

export const llmProviderConfigListSchema = z.array(llmProviderConfigSchema);
export type LlmProviderConfigListDto = z.infer<typeof llmProviderConfigListSchema>;

export const createLlmProviderConfigInputSchema = z.object({
  name: llmProviderConfigNameSchema,
  provider: llmProviderOptionSchema,
  baseUrl: llmProviderConfigBaseUrlSchema.optional(),
  model: llmProviderConfigModelSchema,
  apiKey: llmProviderConfigApiKeySchema.optional(),
});
export type CreateLlmProviderConfigInput = z.infer<typeof createLlmProviderConfigInputSchema>;

export const updateLlmProviderConfigInputSchema = z.object({
  name: llmProviderConfigNameSchema.optional(),
  provider: llmProviderOptionSchema.optional(),
  baseUrl: llmProviderConfigBaseUrlSchema.optional(),
  model: llmProviderConfigModelSchema.optional(),
  apiKey: llmProviderConfigApiKeySchema.nullable().optional(),
});
export type UpdateLlmProviderConfigInput = z.infer<typeof updateLlmProviderConfigInputSchema>;
