import { z } from "zod";

export const characterVisibilitySchema = z.enum(["private", "public"]);

export const characterCoreSchema = z.object({
  description: z.string().trim().min(1).max(8000),
  personality: z.string().trim().max(4000).default(""),
  scenario: z.string().trim().max(4000).default(""),
  firstMessage: z.string().trim().max(2000).default(""),
  exampleDialogue: z.string().trim().max(4000).default(""),
});
export type CharacterCore = z.infer<typeof characterCoreSchema>;

export const createCharacterInputSchema = z.object({
  name: z.string().trim().min(1).max(64),
  nickname: z.string().trim().min(1).max(64).optional(),
  core: characterCoreSchema,
});
export type CreateCharacterInput = z.infer<typeof createCharacterInputSchema>;

export const characterVersionSchema = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  core: characterCoreSchema,
  createdAt: z.iso.datetime(),
});
export type CharacterVersionDto = z.infer<typeof characterVersionSchema>;

export const characterSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  nickname: z.string().nullable(),
  visibility: characterVisibilitySchema,
  currentVersion: characterVersionSchema,
  createdAt: z.iso.datetime(),
});
export type CharacterDto = z.infer<typeof characterSchema>;

export const characterListSchema = z.array(characterSchema);
export type CharacterListDto = z.infer<typeof characterListSchema>;
