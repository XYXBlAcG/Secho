import { z } from "zod";

export const messageSenderTypeSchema = z.enum(["user", "character", "system"]);

export const messageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  parentId: z.uuid().nullable(),
  senderType: messageSenderTypeSchema,
  senderId: z.uuid(),
  content: z.string(),
  promptSnapshotId: z.uuid().nullable(),
  proactiveTriggerId: z.uuid().nullable().optional(),
  createdAt: z.iso.datetime(),
});
export type MessageDto = z.infer<typeof messageSchema>;

export const messageListSchema = z.array(messageSchema);
export type MessageListDto = z.infer<typeof messageListSchema>;

export const sendMessageInputSchema = z.object({
  content: z.string().trim().min(1).max(8000),
});
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

export const regenerateMessageInputSchema = z.object({
  messageId: z.uuid(),
});
export type RegenerateMessageInput = z.infer<typeof regenerateMessageInputSchema>;
