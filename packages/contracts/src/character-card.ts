import { z } from "zod";
import { attributePlanSchema, attributeWeightsSchema } from "./attributes.ts";
import { characterSchema } from "./characters.ts";

export const characterCardImportInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("json"), card: z.unknown() }),
  z.object({ kind: z.literal("png"), pngBase64: z.string().min(1).max(12_000_000) }),
]);
export type CharacterCardImportInput = z.infer<typeof characterCardImportInputSchema>;

export const characterCardImportResultSchema = z.object({
  character: characterSchema,
  suggestedAttributeWeights: attributeWeightsSchema,
  attributePlan: attributePlanSchema,
  warnings: z.array(z.string()),
});
export type CharacterCardImportResult = z.infer<typeof characterCardImportResultSchema>;

export const characterCardExportFormatSchema = z.enum(["v2", "v3"]);
export type CharacterCardExportFormat = z.infer<typeof characterCardExportFormatSchema>;

export const characterCardExportFileSchema = z.object({
  spec: z.enum(["chara_card_v2", "chara_card_v3"]),
  spec_version: z.string(),
  data: z.record(z.string(), z.unknown()),
});
export type CharacterCardExportFile = z.infer<typeof characterCardExportFileSchema>;
