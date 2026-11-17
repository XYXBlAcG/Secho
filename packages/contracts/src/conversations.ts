import { z } from "zod";

export const conversationModeSchema = z.enum(["companion", "stage", "work"]);
export type ConversationMode = z.infer<typeof conversationModeSchema>;

export const chatModeSchema = z.enum(["companion", "work"]);
export type ChatMode = z.infer<typeof chatModeSchema>;

export function chatModeForConversation(mode: ConversationMode): ChatMode {
  return mode === "work" ? "work" : "companion";
}

export const createConversationInputSchema = z.object({
  characterId: z.uuid(),
  title: z.string().trim().min(1).max(120).optional(),
  mode: chatModeSchema.default("companion"),
});
export type CreateConversationInput = z.infer<typeof createConversationInputSchema>;

export const conversationSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  characterVersionId: z.uuid(),
  mode: conversationModeSchema,
  title: z.string().nullable(),
  activeLeafMessageId: z.uuid().nullable(),
  lastMessageAt: z.iso.datetime().nullable(),
  lastMessagePreview: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type ConversationDto = z.infer<typeof conversationSchema>;

export const conversationListSchema = z.array(conversationSchema);
export type ConversationListDto = z.infer<typeof conversationListSchema>;
