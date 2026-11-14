import { z } from "zod";
import { attributePlanSchema } from "./attributes.ts";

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
  memoryIds: z.array(z.uuid()),
  createdAt: z.iso.datetime(),
});
export type PromptSnapshotDetailDto = z.infer<typeof promptSnapshotDetailSchema>;
