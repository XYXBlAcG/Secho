import { generationTraceSchema } from "./chat-capabilities.ts";
import { z } from "zod";
import { attributePlanSchema } from "./attributes.ts";
import { dialoguePolicySchema } from "./dialogue-policy.ts";

export const promptSnapshotDetailSchema = z.object({
  id: z.uuid(),
  messageId: z.uuid().nullable(),
  model: z.string(),
  templateVersion: z.string(),
  hash: z.string(),
  tokenCounts: z.object({
    prompt: z.number(),
    contextWindow: z.number(),
    reservedOutput: z.number(),
  }),
  attributePlan: attributePlanSchema.nullable(),
  policy: dialoguePolicySchema.nullable().optional(),
  memoryIds: z.array(z.uuid()),
  trace: z.array(generationTraceSchema).optional(),
  createdAt: z.iso.datetime(),
});
export type PromptSnapshotDetailDto = z.infer<typeof promptSnapshotDetailSchema>;
