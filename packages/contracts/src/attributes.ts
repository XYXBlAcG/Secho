import { z } from "zod";
import { stableHash } from "companion-core";

export const attributeCategorySchema = z.enum([
  "appearance",
  "personality",
  "relationship",
  "speech",
  "habit",
  "ability",
  "background",
]);
export type AttributeCategory = z.infer<typeof attributeCategorySchema>;

export const attributeIdSchema = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);

export const attributeNamesSchema = z.object({
  zh: z.string().trim().min(1).max(24),
  en: z.string().trim().min(1).max(64).optional(),
  ja: z.string().trim().min(1).max(24).optional(),
});

export const attributeFragmentsSchema = z.object({
  behavior: z.string().trim().min(1).max(200),
  speech: z.string().trim().min(1).max(200).optional(),
  appearance: z.string().trim().min(1).max(200).optional(),
});

export const attributeBandsSchema = z.tuple([
  z.string().trim().min(1).max(80),
  z.string().trim().min(1).max(80),
  z.string().trim().min(1).max(80),
  z.string().trim().min(1).max(80),
  z.string().trim().min(1).max(80),
]);

export const attributeConflictSchema = z.object({
  target: attributeIdSchema,
  kind: z.enum(["hard", "soft"]),
  note: z.string().trim().min(1).max(120),
});

export const attributeDefinitionSchema = z.object({
  id: attributeIdSchema,
  category: attributeCategorySchema,
  parent: attributeIdSchema.optional(),
  names: attributeNamesSchema,
  description: z.string().trim().min(1).max(120),
  fragments: attributeFragmentsSchema,
  bands: attributeBandsSchema,
  conflicts: z.array(attributeConflictSchema).max(12).default([]),
  synergies: z.array(attributeIdSchema).max(8).default([]),
  source: z.string().trim().min(1).max(64).default("secho-curated"),
  version: z.number().int().positive().default(1),
});
export type AttributeDefinition = z.infer<typeof attributeDefinitionSchema>;

export const attributeDefinitionsSchema = z.array(attributeDefinitionSchema);

export const attributeWeightSchema = z.object({
  weight: z.number().int().min(0).max(100),
  locked: z.boolean().default(false),
});
export type AttributeWeight = z.infer<typeof attributeWeightSchema>;

export const attributeWeightsSchema = z.record(attributeIdSchema, attributeWeightSchema);
export type AttributeWeights = z.infer<typeof attributeWeightsSchema>;

export const attributeSelectionSchema = z.object({
  attributeId: attributeIdSchema,
  category: attributeCategorySchema,
  name: z.string(),
  weight: z.number().int(),
  band: z.number().int().min(0).max(4),
  bandText: z.string(),
  behavior: z.string(),
  speech: z.string().nullable(),
  appearance: z.string().nullable(),
});
export type AttributeSelection = z.infer<typeof attributeSelectionSchema>;

export const attributeConflictResolutionSchema = z.object({
  kind: z.enum(["hard", "soft"]),
  attributes: z.array(attributeIdSchema).length(2),
  kept: z.array(attributeIdSchema),
  dropped: z.array(attributeIdSchema),
  note: z.string(),
});
export type AttributeConflictResolution = z.infer<typeof attributeConflictResolutionSchema>;

export const attributeDroppedSchema = z.object({
  attributeId: attributeIdSchema,
  reason: z.enum(["hard-conflict", "category-budget", "subsumed-by-child"]),
});
export type AttributeDropped = z.infer<typeof attributeDroppedSchema>;

export const categoryBudgetsSchema = z.object({
  appearance: z.number().int().min(0).max(100),
  personality: z.number().int().min(0).max(100),
  relationship: z.number().int().min(0).max(100),
  speech: z.number().int().min(0).max(100),
  habit: z.number().int().min(0).max(100),
  ability: z.number().int().min(0).max(100),
  background: z.number().int().min(0).max(100),
});
export type CategoryBudgets = z.infer<typeof categoryBudgetsSchema>;

export const attributePlanSchema = z.object({
  templateVersion: z.string(),
  selections: z.array(attributeSelectionSchema),
  dropped: z.array(attributeDroppedSchema),
  conflicts: z.array(attributeConflictResolutionSchema),
  synergies: z.array(z.object({ attributes: z.array(attributeIdSchema), note: z.string() })),
  categoryBudgets: categoryBudgetsSchema,
  hash: z.string(),
});
export type AttributePlan = z.infer<typeof attributePlanSchema>;

export function computeAttributePlanHash(input: {
  weights: AttributeWeights;
  categoryBudgets: CategoryBudgets;
  definitionsVersion: number;
}): string {
  const normalizedWeights = Object.keys(input.weights)
    .sort()
    .map((id) => [id, input.weights[id]?.weight ?? 0]);
  return stableHash(
    JSON.stringify({
      weights: normalizedWeights,
      categoryBudgets: input.categoryBudgets,
      definitionsVersion: input.definitionsVersion,
    }),
  );
}
