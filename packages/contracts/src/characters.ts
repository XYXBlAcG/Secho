import { z } from "zod";
import { speechProfileSchema } from "./speech.ts";
import {
  attributeDefinitionsSchema,
  attributePlanSchema,
  attributeWeightsSchema,
} from "./attributes.ts";

export const characterVisibilitySchema = z.enum(["private", "public"]);

export const CHARACTER_PROFILE_TOTAL_CHARS = 30_000;

export const pragmaticsStrategySchema = z.object({
  id: z.string().trim().min(1).max(40),
  when: z.string().trim().min(1).max(300),
  example: z.string().trim().min(1).max(600),
});
export type PragmaticsStrategy = z.infer<typeof pragmaticsStrategySchema>;

export const characterPragmaticsSchema = z.object({
  register: z.string().trim().max(1_200).optional(),
  strategies: z.array(pragmaticsStrategySchema).max(10).default([]),
  rhetoric: z.string().trim().max(1_200).optional(),
  slang: z.string().trim().max(600).optional(),
  repair: z.string().trim().max(800).optional(),
});
export type CharacterPragmatics = z.infer<typeof characterPragmaticsSchema>;

export const dialogueCounterpartSchema = z.object({
  name: z.string().trim().min(1).max(64),
  address: z.string().trim().max(64).optional(),
  sharedKnowledge: z.string().trim().max(1_000).optional(),
  userVoice: z.array(z.string().trim().min(1).max(300)).max(5).default([]),
});
export type DialogueCounterpart = z.infer<typeof dialogueCounterpartSchema>;

const characterProfileContentSchema = z.object({
  longDescription: z.string().trim().max(20_000).optional(),
  speechStyle: z.string().trim().max(4_000).optional(),
  pragmatics: characterPragmaticsSchema.optional(),
  counterpart: dialogueCounterpartSchema.optional(),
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
  add(profile.pragmatics?.register);
  for (const strategy of profile.pragmatics?.strategies ?? []) {
    add(strategy.when);
    add(strategy.example);
  }
  add(profile.pragmatics?.rhetoric);
  add(profile.pragmatics?.slang);
  add(profile.pragmatics?.repair);
  add(profile.counterpart?.name);
  add(profile.counterpart?.address);
  add(profile.counterpart?.sharedKnowledge);
  for (const line of profile.counterpart?.userVoice ?? []) add(line);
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
