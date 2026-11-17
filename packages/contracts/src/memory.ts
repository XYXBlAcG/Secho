import { z } from "zod";
import type { ConversationMode } from "./conversations.ts";

export const memoryRealmSchema = z.enum(["companion", "work", "shared"]);
export type MemoryRealm = z.infer<typeof memoryRealmSchema>;

export function memoryRealmForMode(mode: ConversationMode): MemoryRealm {
  return mode === "work" ? "work" : "companion";
}

export const memoryKindSchema = z.enum([
  "fact",
  "preference",
  "boundary",
  "episode",
  "summary",
  "promise",
  "relationship_event",
]);
export type MemoryKind = z.infer<typeof memoryKindSchema>;

export const memoryScopeSchema = z.enum(["user_global", "character_user", "conversation"]);
export type MemoryScope = z.infer<typeof memoryScopeSchema>;

export const memorySensitivitySchema = z.enum(["normal", "sensitive", "secret"]);
export type MemorySensitivity = z.infer<typeof memorySensitivitySchema>;

export const memoryStatusSchema = z.enum(["active", "deleted", "superseded"]);
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;

export const memorySchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  realm: memoryRealmSchema,
  kind: memoryKindSchema,
  scope: memoryScopeSchema,
  content: z.string(),
  importance: z.number().int().min(1).max(10),
  confidence: z.number().min(0).max(1),
  sensitivity: memorySensitivitySchema,
  status: memoryStatusSchema,
  sourceMessageIds: z.array(z.uuid()),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MemoryDto = z.infer<typeof memorySchema>;

export const memoryListSchema = z.array(memorySchema);
export type MemoryListDto = z.infer<typeof memoryListSchema>;

export const updateMemoryInputSchema = z.object({
  content: z.string().trim().min(1).max(500).optional(),
  importance: z.number().int().min(1).max(10).optional(),
  status: z.enum(["active", "deleted"]).optional(),
  realm: z.literal("shared").optional(),
});
export type UpdateMemoryInput = z.infer<typeof updateMemoryInputSchema>;

export const memoryExtractionRunStatusSchema = z.enum(["pending", "applied", "failed"]);
export type MemoryExtractionRunStatus = z.infer<typeof memoryExtractionRunStatusSchema>;
