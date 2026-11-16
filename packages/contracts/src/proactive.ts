import { z } from "zod";

export const proactiveFrequencySchema = z.enum(["low", "normal", "high"]);
export type ProactiveFrequency = z.infer<typeof proactiveFrequencySchema>;

export const proactiveTriggerKindSchema = z.enum(["greeting", "reconnect", "memory_followup"]);
export type ProactiveTriggerKind = z.infer<typeof proactiveTriggerKindSchema>;

export const proactiveTriggerStatusSchema = z.enum(["pending", "sent", "skipped", "failed"]);
export type ProactiveTriggerStatus = z.infer<typeof proactiveTriggerStatusSchema>;

export const proactiveFeedbackRatingSchema = z.enum(["like", "dislike"]);
export type ProactiveFeedbackRating = z.infer<typeof proactiveFeedbackRatingSchema>;

export const proactiveQuietTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "静默时间格式应为 HH:mm");

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const proactiveTimeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, "时区必须是合法的 IANA 时区");

export const proactivePreferencesSchema = z.object({
  characterId: z.uuid(),
  enabled: z.boolean(),
  frequency: proactiveFrequencySchema,
  quietStart: proactiveQuietTimeSchema,
  quietEnd: proactiveQuietTimeSchema,
  timezone: proactiveTimeZoneSchema,
  pausedUntil: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export type ProactivePreferencesDto = z.infer<typeof proactivePreferencesSchema>;

export const updateProactivePreferencesInputSchema = z.object({
  enabled: z.boolean().optional(),
  frequency: proactiveFrequencySchema.optional(),
  quietStart: proactiveQuietTimeSchema.optional(),
  quietEnd: proactiveQuietTimeSchema.optional(),
  timezone: proactiveTimeZoneSchema.optional(),
  pausedUntil: z.iso.datetime().nullable().optional(),
});
export type UpdateProactivePreferencesInput = z.infer<typeof updateProactivePreferencesInputSchema>;

export const proactiveTriggerSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  kind: proactiveTriggerKindSchema,
  reason: z.string(),
  score: z.number().min(0).max(1),
  status: proactiveTriggerStatusSchema,
  messageId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
});
export type ProactiveTriggerDto = z.infer<typeof proactiveTriggerSchema>;

export const proactiveTriggerListSchema = z.array(proactiveTriggerSchema);
export type ProactiveTriggerListDto = z.infer<typeof proactiveTriggerListSchema>;

export const proactiveFeedbackInputSchema = z.object({
  rating: proactiveFeedbackRatingSchema,
  note: z.string().trim().max(200).optional(),
});
export type ProactiveFeedbackInput = z.infer<typeof proactiveFeedbackInputSchema>;

export const proactiveFeedbackSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  messageId: z.uuid(),
  triggerId: z.uuid().nullable(),
  rating: proactiveFeedbackRatingSchema,
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type ProactiveFeedbackDto = z.infer<typeof proactiveFeedbackSchema>;
