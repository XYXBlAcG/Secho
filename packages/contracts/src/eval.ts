import { z } from "zod";

export const evalRunSourceSchema = z.enum(["imported", "generated"]);
export type EvalRunSource = z.infer<typeof evalRunSourceSchema>;

export const evalRunStatusSchema = z.enum(["active", "closed"]);
export type EvalRunStatus = z.infer<typeof evalRunStatusSchema>;

export const evalSampleSlotSchema = z.enum(["A", "B"]);
export type EvalSampleSlot = z.infer<typeof evalSampleSlotSchema>;

export const evalBlindOrderSchema = z.enum(["AB", "BA"]);
export type EvalBlindOrder = z.infer<typeof evalBlindOrderSchema>;

export const evalPreferenceSchema = z.enum(["left", "right", "both", "neither", "skip"]);
export type EvalPreference = z.infer<typeof evalPreferenceSchema>;

export const evalRatingTagSchema = z.enum(["语气", "策略", "设定", "关系", "事实", "太刻意"]);
export type EvalRatingTag = z.infer<typeof evalRatingTagSchema>;

export const evalScoreSchema = z
  .object({
    naturalness: z.number().int().min(1).max(5).optional(),
    voice: z.number().int().min(1).max(5).optional(),
    contextFit: z.number().int().min(1).max(5).optional(),
    grounding: z.number().int().min(1).max(5).optional(),
  })
  .strict();
export type EvalScore = z.infer<typeof evalScoreSchema>;

export const evalRunSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  source: evalRunSourceSchema,
  status: evalRunStatusSchema,
  sourceHash: z.string().nullable(),
  dataset: z.record(z.string(), z.unknown()),
  model: z.string().nullable(),
  caseCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
});
export type EvalRunDto = z.infer<typeof evalRunSchema>;

export const evalRunListSchema = z.array(evalRunSchema);
export type EvalRunListDto = z.infer<typeof evalRunListSchema>;

export const evalHistoryEntrySchema = z.object({
  speaker: z.enum(["user", "character"]),
  text: z.string(),
});
export type EvalHistoryEntry = z.infer<typeof evalHistoryEntrySchema>;

export const evalCaseContextSchema = z.object({
  caseId: z.uuid(),
  characterName: z.string(),
  counterpartName: z.string().nullable(),
  mode: z.enum(["companion", "work"]).nullable(),
  relationship: z.string().nullable(),
  prehistory: z.array(evalHistoryEntrySchema),
  userMessages: z.array(z.string()),
  acceptableStrategies: z.array(z.string()),
  factConstraints: z.array(z.string()),
  scoringAnchor: z.string().nullable(),
  orderIndex: z.number().int().nonnegative(),
});
export type EvalCaseContext = z.infer<typeof evalCaseContextSchema>;

export const evalCandidateSchema = z.object({ sampleId: z.uuid(), text: z.string() });
export type EvalCandidate = z.infer<typeof evalCandidateSchema>;

export const evalProgressSchema = z.object({
  total: z.number().int().nonnegative(),
  rated: z.number().int().nonnegative(),
});
export type EvalProgress = z.infer<typeof evalProgressSchema>;

export const evalNextCaseSchema = z.object({
  run: evalRunSchema,
  progress: evalProgressSchema,
  case: evalCaseContextSchema,
  candidates: z.tuple([evalCandidateSchema, evalCandidateSchema]),
});
export type EvalNextCaseDto = z.infer<typeof evalNextCaseSchema>;

export const evalSampleRevealSchema = z.object({
  sampleId: z.uuid(),
  slot: evalSampleSlotSchema,
  variantLabel: z.string(),
  variantConfig: z.record(z.string(), z.unknown()),
  deliveredText: z.string(),
  rawText: z.string(),
  internalPolicy: z.unknown().nullable(),
  meta: z.record(z.string(), z.unknown()),
});
export type EvalSampleReveal = z.infer<typeof evalSampleRevealSchema>;

export const evalRatingSchema = z.object({
  id: z.uuid(),
  caseId: z.uuid(),
  preference: evalPreferenceSchema,
  scores: evalScoreSchema.nullable(),
  tags: z.array(evalRatingTagSchema),
  annotations: z.array(z.object({ sampleId: z.uuid().nullable(), quote: z.string() })),
  rewrite: z.string().nullable(),
  createdAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
});
export type EvalRatingDto = z.infer<typeof evalRatingSchema>;

export const evalSubmitRatingInputSchema = z.object({
  preference: evalPreferenceSchema,
  scores: evalScoreSchema.nullable().optional(),
  tags: z.array(evalRatingTagSchema).max(6).default([]),
  annotations: z
    .array(z.object({ sampleId: z.uuid().nullable(), quote: z.string().trim().min(1).max(120) }))
    .max(10)
    .default([]),
  rewrite: z.string().trim().max(500).nullable().optional(),
});
export type EvalSubmitRatingInput = z.infer<typeof evalSubmitRatingInputSchema>;

export const evalSubmitRatingResultSchema = z.object({
  rating: evalRatingSchema,
  reveal: z.tuple([evalSampleRevealSchema, evalSampleRevealSchema]),
});
export type EvalSubmitRatingResult = z.infer<typeof evalSubmitRatingResultSchema>;

export const evalRunDetailSchema = z.object({
  run: evalRunSchema,
  progress: evalProgressSchema,
  ratings: z.array(evalRatingSchema),
});
export type EvalRunDetailDto = z.infer<typeof evalRunDetailSchema>;

export const evalSummarySchema = z.object({
  runId: z.uuid(),
  totalCases: z.number().int().nonnegative(),
  ratedCases: z.number().int().nonnegative(),
  preferenceCounts: z.record(evalPreferenceSchema, z.number().int().nonnegative()),
  tagCounts: z.record(evalRatingTagSchema, z.number().int().nonnegative()),
  byCharacter: z.array(
    z.object({
      characterName: z.string(),
      cases: z.number().int().nonnegative(),
      rated: z.number().int().nonnegative(),
      preferences: z.record(evalPreferenceSchema, z.number().int().nonnegative()),
    }),
  ),
  scores: z.object({
    naturalness: z.array(z.number().int().min(1).max(5)),
    voice: z.array(z.number().int().min(1).max(5)),
    contextFit: z.array(z.number().int().min(1).max(5)),
    grounding: z.array(z.number().int().min(1).max(5)),
  }),
});
export type EvalSummaryDto = z.infer<typeof evalSummarySchema>;
