import { z } from "zod";
import { speechProfileSchema } from "./speech.ts";
import {
  attributeDefinitionsSchema,
  attributePlanSchema,
  attributeWeightsSchema,
} from "./attributes.ts";

export const characterVisibilitySchema = z.enum(["private", "public"]);

export const CHARACTER_PROFILE_TOTAL_CHARS = 30_000;

const characterProfileContentSchema = z.object({
  longDescription: z.string().trim().max(20_000).optional(),
  speechStyle: z.string().trim().max(4_000).optional(),
  speech: speechProfileSchema.optional(),
  relationships: z.string().trim().max(4_000).optional(),
  worldSetting: z.string().trim().max(6_000).optional(),
  greetingVariants: z.array(z.string().trim().max(2_000)).max(5).default([]),
  quirks: z.array(z.string().trim().max(200)).default([]),
  exampleDialogues: z
    .array(
      z.object({
        user: z.string().trim().max(2_000),
        assistant: z.string().trim().max(4_000),
      }),
    )
    .max(10)
    .default([]),
  stickerPacks: z.array(z.string().trim().max(120)).max(3).default([]),
});

type CharacterProfileContent = z.output<typeof characterProfileContentSchema>;

export function countCharacterProfileChars(profile: CharacterProfileContent): number {
  let total = 0;
  const add = (value: unknown): void => {
    if (typeof value === "string") total += value.length;
  };
  add(profile.longDescription);
  add(profile.speechStyle);
  for (const filler of profile.speech?.fillers ?? []) add(filler);
  add(profile.relationships);
  add(profile.worldSetting);
  for (const pack of profile.stickerPacks) add(pack);
  for (const item of Array.isArray(profile.greetingVariants) ? profile.greetingVariants : [])
    add(item);
  for (const item of Array.isArray(profile.quirks) ? profile.quirks : []) add(item);
  for (const dialogue of Array.isArray(profile.exampleDialogues) ? profile.exampleDialogues : []) {
    add(dialogue?.user);
    add(dialogue?.assistant);
  }
  return total;
}

export const characterProfileSchema = characterProfileContentSchema.refine(
  (profile) => countCharacterProfileChars(profile) <= CHARACTER_PROFILE_TOTAL_CHARS,
  { message: `深度资料合计不能超过 ${CHARACTER_PROFILE_TOTAL_CHARS} 字符` },
);
export type CharacterProfile = z.infer<typeof characterProfileSchema>;

export const characterCoreSchema = z.object({
  description: z.string().trim().min(1).max(20_000),
  personality: z.string().trim().max(12_000).default(""),
  scenario: z.string().trim().max(8_000).default(""),
  firstMessage: z.string().trim().max(4_000).default(""),
  exampleDialogue: z.string().trim().max(12_000).default(""),
});
export type CharacterCore = z.infer<typeof characterCoreSchema>;

export const createCharacterInputSchema = z.object({
  name: z.string().trim().min(1).max(64),
  nickname: z.string().trim().min(1).max(64).optional(),
  core: characterCoreSchema,
  profile: characterProfileSchema.nullable().optional(),
  attributeWeights: attributeWeightsSchema.optional(),
});
export type CreateCharacterInput = z.infer<typeof createCharacterInputSchema>;

export const characterVersionSchema = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  core: characterCoreSchema,
  profile: characterProfileSchema.nullable(),
  attributeWeights: attributeWeightsSchema,
  createdAt: z.iso.datetime(),
});
export type CharacterVersionDto = z.infer<typeof characterVersionSchema>;

export const characterSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  nickname: z.string().nullable(),
  visibility: characterVisibilitySchema,
  personaFrozen: z.boolean(),
  currentVersion: characterVersionSchema,
  createdAt: z.iso.datetime(),
});
export type CharacterDto = z.infer<typeof characterSchema>;

export const setPersonaFrozenInputSchema = z.object({ frozen: z.boolean() });
export type SetPersonaFrozenInput = z.infer<typeof setPersonaFrozenInputSchema>;

export const characterVersionListSchema = z.array(characterVersionSchema);
export type CharacterVersionListDto = z.infer<typeof characterVersionListSchema>;

export const characterListSchema = z.array(characterSchema);
export type CharacterListDto = z.infer<typeof characterListSchema>;

export const updateCharacterVersionInputSchema = z.object({
  core: characterCoreSchema,
  profile: characterProfileSchema.nullable().optional(),
  attributeWeights: attributeWeightsSchema,
});
export type UpdateCharacterVersionInput = z.infer<typeof updateCharacterVersionInputSchema>;

export const attributeCatalogSchema = z.object({
  definitions: attributeDefinitionsSchema,
  categoryBudgets: z.record(z.string(), z.number()),
  categoryLabels: z.record(z.string(), z.string()),
});
export type AttributeCatalogDto = z.infer<typeof attributeCatalogSchema>;

export const previewPersonaInputSchema = z.object({
  attributeWeights: attributeWeightsSchema,
  scenario: z.string().trim().min(1).max(200).optional(),
});
export type PreviewPersonaInput = z.infer<typeof previewPersonaInputSchema>;

export const previewPersonaResultSchema = z.object({
  attributePlan: attributePlanSchema,
  reply: z.string(),
});
export type PreviewPersonaResult = z.infer<typeof previewPersonaResultSchema>;

export const characterAddressSchema = z.object({ address: z.string().nullable() });
export type CharacterAddressDto = z.infer<typeof characterAddressSchema>;

export const saveCharacterAddressInputSchema = z.object({
  address: z.string().trim().max(24).nullable(),
});
export type SaveCharacterAddressInput = z.infer<typeof saveCharacterAddressInputSchema>;

export const characterPresetSchema = z.object({
  id: z.string(),
  name: z.string(),
  nickname: z.string().nullable(),
  description: z.string(),
  tags: z.array(z.string()),
  defaultAddress: z.string().max(24).nullable().optional(),
  personaFrozenByDefault: z.boolean().default(false),
});
export type CharacterPresetDto = z.infer<typeof characterPresetSchema>;

export const characterPresetListSchema = z.array(characterPresetSchema);
export type CharacterPresetListDto = z.infer<typeof characterPresetListSchema>;
