import { z } from "zod";

const rate = z.number().min(0).max(1);

export const speechProfileSchema = z.object({
  cadence: z.enum(["bursty", "measured", "slow"]).default("measured"),
  fragmentRate: rate.default(0.25),
  punctuationless: rate.default(0),
  typoRate: z.number().min(0).max(0.03).default(0),
  emojiRate: rate.default(0.1),
  stickerRate: rate.default(0.15),
  fillers: z.array(z.string().trim().min(1).max(30)).max(12).default([]),
});
export type SpeechProfile = z.infer<typeof speechProfileSchema>;
