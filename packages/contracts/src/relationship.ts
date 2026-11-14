import { z } from "zod";

export const relationshipStageSchema = z.enum([
  "stranger",
  "acquaintance",
  "familiar",
  "close",
  "bonded",
]);
export type RelationshipStage = z.infer<typeof relationshipStageSchema>;

export const relationshipIntentSchema = z.enum([
  "friend",
  "romantic",
  "mentor",
  "colleague",
  "rival",
]);
export type RelationshipIntent = z.infer<typeof relationshipIntentSchema>;

export const relationshipSchema = z.object({
  characterId: z.uuid(),
  stage: relationshipStageSchema,
  intent: relationshipIntentSchema,
  familiarity: z.number().int().min(0).max(100),
  trust: z.number().int().min(0).max(100),
  affection: z.number().int().min(0).max(100),
  tension: z.number().int().min(0).max(100),
  interactionCount: z.number().int().nonnegative(),
  lastInteractionAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export type RelationshipDto = z.infer<typeof relationshipSchema>;

export const updateRelationshipInputSchema = z.object({
  intent: relationshipIntentSchema.optional(),
});
export type UpdateRelationshipInput = z.infer<typeof updateRelationshipInputSchema>;

export const traitSignalKindSchema = z.enum([
  "explicit_preference",
  "correction",
  "praise",
  "inference",
  "negative_feedback",
]);
export type TraitSignalKind = z.infer<typeof traitSignalKindSchema>;

export const traitTimelineEntrySchema = z.object({
  id: z.uuid(),
  attributeId: z.string(),
  attributeName: z.string(),
  beforeWeight: z.number().int(),
  afterWeight: z.number().int(),
  delta: z.number().int(),
  reason: z.string(),
  approvedBy: z.enum(["auto", "user"]),
  createdAt: z.iso.datetime(),
});
export type TraitTimelineEntryDto = z.infer<typeof traitTimelineEntrySchema>;

export const personaAdaptationSchema = z.object({
  attributeId: z.string(),
  attributeName: z.string(),
  baseWeight: z.number().int(),
  effectiveWeight: z.number().int(),
  offset: z.number().int(),
  locked: z.boolean(),
});
export type PersonaAdaptationDto = z.infer<typeof personaAdaptationSchema>;

export const personaStateSchema = z.object({
  characterId: z.uuid(),
  baseVersion: z.number().int(),
  adaptations: z.array(personaAdaptationSchema),
  timeline: z.array(traitTimelineEntrySchema),
  updatedAt: z.iso.datetime().nullable(),
});
export type PersonaStateDto = z.infer<typeof personaStateSchema>;

export const rollbackPersonaInputSchema = z.object({
  updateId: z.uuid().optional(),
});
export type RollbackPersonaInput = z.infer<typeof rollbackPersonaInputSchema>;
