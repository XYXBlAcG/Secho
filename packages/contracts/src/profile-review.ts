import { z } from "zod";
import { memorySensitivitySchema } from "./memory.ts";

export const profileReviewStatusSchema = z.enum(["pending", "accepted", "dismissed"]);
export type ProfileReviewStatus = z.infer<typeof profileReviewStatusSchema>;

export const profileReviewSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  content: z.string(),
  sensitivity: memorySensitivitySchema.default("normal"),
  invalidatedAt: z.iso.datetime().nullable().optional(),
  status: profileReviewStatusSchema,
  createdAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
});
export type ProfileReviewDto = z.infer<typeof profileReviewSchema>;

export const profileReviewListSchema = z.array(profileReviewSchema);
export type ProfileReviewListDto = z.infer<typeof profileReviewListSchema>;
