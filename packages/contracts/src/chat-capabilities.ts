import { z } from "zod";

export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const IMAGE_MAX_COUNT = 4;
export const imageMediaTypeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);
export type ImageMediaType = z.infer<typeof imageMediaTypeSchema>;
export const imageAttachmentSchema = z.object({
  id: z.uuid(),
  mediaType: imageMediaTypeSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().length(64),
});
export type ImageAttachmentDto = z.infer<typeof imageAttachmentSchema>;
export const webSourceSchema = z.object({
  url: z.url().max(2000),
  title: z.string().max(500),
  retrievedAt: z.iso.datetime(),
  publishedAt: z.string().max(100).optional(),
});
export type WebSource = z.infer<typeof webSourceSchema>;
export const searchSettingsSchema = z.object({
  enabled: z.boolean(),
  hasApiKey: z.boolean(),
  apiKeyHint: z.string().nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type SearchSettingsDto = z.infer<typeof searchSettingsSchema>;
export const saveSearchSettingsSchema = z.object({
  enabled: z.boolean(),
  apiKey: z.string().trim().min(1).max(4096).nullable().optional(),
});
export type SaveSearchSettingsInput = z.infer<typeof saveSearchSettingsSchema>;
export const searchQuerySchema = z.object({
  query: z.string().trim().min(1).max(1000),
  objective: z.string().trim().min(1).max(1200),
});
export const readWebPageSchema = z.object({
  urls: z
    .array(z.url().refine((url) => new URL(url).protocol === "https:", "只读取 HTTPS 网页"))
    .min(1)
    .max(2),
});
export const generationTraceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("model"),
    step: z.number().int(),
    text: z.string(),
    toolCalls: z.array(z.object({ id: z.string(), name: z.string(), arguments: z.string() })),
    inputTokens: z.number(),
    outputTokens: z.number(),
    latencyMs: z.number(),
    estimated: z.boolean(),
    error: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("tool"),
    name: z.string(),
    arguments: z.string(),
    output: z.string(),
    sources: z.array(webSourceSchema),
    isError: z.boolean(),
  }),
  z.object({
    kind: z.literal("policy"),
    text: z.string(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    latencyMs: z.number(),
    estimated: z.boolean(),
    error: z.string().nullable(),
  }),
]);
export type GenerationTrace = z.infer<typeof generationTraceSchema>;

export const searchConnectionResultSchema = z.object({ ok: z.boolean(), message: z.string() });
