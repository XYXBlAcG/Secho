import { z } from "zod";

export const llmProviderOptionSchema = z.enum([
  "fake",
  "openai-compatible",
  "opencode-go",
  "ollama",
]);
export type LlmProviderOption = z.infer<typeof llmProviderOptionSchema>;

export const llmSettingsSchema = z.object({
  provider: llmProviderOptionSchema,
  baseUrl: z.string().nullable(),
  model: z.string(),
  hasApiKey: z.boolean(),
  apiKeyHint: z.string().nullable(),
  source: z.enum(["user", "server-default"]),
  updatedAt: z.iso.datetime().nullable(),
});
export type LlmSettingsDto = z.infer<typeof llmSettingsSchema>;

export const saveLlmSettingsInputSchema = z.object({
  provider: llmProviderOptionSchema,
  baseUrl: z.string().trim().max(500).optional(),
  model: z.string().trim().min(1).max(120),
  apiKey: z.string().trim().min(1).max(4096).optional(),
});
export type SaveLlmSettingsInput = z.infer<typeof saveLlmSettingsInputSchema>;

export const llmSettingsTestResultSchema = z.object({
  ok: z.boolean(),
  model: z.string(),
  latencyMs: z.number().int().nonnegative().nullable(),
  message: z.string().nullable(),
});
export type LlmSettingsTestResult = z.infer<typeof llmSettingsTestResultSchema>;
