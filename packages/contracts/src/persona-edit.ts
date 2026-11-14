import { z } from "zod";
import { attributePlanSchema } from "./attributes.ts";
import { messageSchema } from "./messages.ts";

export const personaEditInputSchema = z.object({
  instruction: z.string().trim().min(1).max(200),
});
export type PersonaEditInput = z.infer<typeof personaEditInputSchema>;

export const personaPatchSchema = z.object({
  attributeId: z.string(),
  name: z.string(),
  beforeWeight: z.number().int().min(0).max(100),
  afterWeight: z.number().int().min(0).max(100),
  reason: z.string(),
});
export type PersonaPatchDto = z.infer<typeof personaPatchSchema>;

export const personaEditResultSchema = z.object({
  patches: z.array(personaPatchSchema),
  attributePlan: attributePlanSchema,
});
export type PersonaEditResult = z.infer<typeof personaEditResultSchema>;

export const messageBranchesSchema = z.object({
  messageId: z.uuid(),
  parentId: z.uuid().nullable(),
  index: z.number().int().min(0),
  total: z.number().int().min(1),
  branches: z.array(messageSchema),
  activeLeafId: z.uuid().nullable(),
});
export type MessageBranchesDto = z.infer<typeof messageBranchesSchema>;

export const switchActiveLeafInputSchema = z.object({ messageId: z.uuid() });
export type SwitchActiveLeafInput = z.infer<typeof switchActiveLeafInputSchema>;
