import { z } from "zod";

export const telegramSettingsSchema = z.object({
  hasToken: z.boolean(),
  tokenHint: z.string().nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type TelegramSettingsDto = z.infer<typeof telegramSettingsSchema>;

export const saveTelegramSettingsInputSchema = z.object({
  botToken: z.string().trim().min(20).max(200),
});
export type SaveTelegramSettingsInput = z.infer<typeof saveTelegramSettingsInputSchema>;

export const telegramLinkStatusSchema = z.enum(["active", "revoked"]);
export type TelegramLinkStatus = z.infer<typeof telegramLinkStatusSchema>;

export const telegramLinkSchema = z.object({
  id: z.uuid(),
  chatId: z.string(),
  username: z.string().nullable(),
  activeConversationId: z.uuid().nullable().optional(),
  status: telegramLinkStatusSchema,
  linkedAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
});
export type TelegramLinkDto = z.infer<typeof telegramLinkSchema>;

export const telegramLinkListSchema = z.array(telegramLinkSchema);
export type TelegramLinkListDto = z.infer<typeof telegramLinkListSchema>;

export const telegramBindCodeSchema = z.object({
  code: z.string(),
  expiresAt: z.iso.datetime(),
});
export type TelegramBindCodeDto = z.infer<typeof telegramBindCodeSchema>;
