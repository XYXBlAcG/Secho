import { imageAttachmentSchema, webSourceSchema, IMAGE_MAX_COUNT } from "./chat-capabilities.ts";
import { generatedImageSchema } from "./media.ts";
import { z } from "zod";

export const messageSenderTypeSchema = z.enum(["user", "character", "system"]);

export const messageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  parentId: z.uuid().nullable(),
  senderType: messageSenderTypeSchema,
  senderId: z.uuid(),
  content: z.string(),
  stickers: z.array(z.string()).optional(),
  attachments: z.array(imageAttachmentSchema).optional(),
  media: z.array(generatedImageSchema).optional(),
  sources: z.array(webSourceSchema).optional(),
  promptSnapshotId: z.uuid().nullable(),
  proactiveTriggerId: z.uuid().nullable().optional(),
  createdAt: z.iso.datetime(),
});
export type MessageDto = z.infer<typeof messageSchema>;

export const messageListSchema = z.array(messageSchema);
export type MessageListDto = z.infer<typeof messageListSchema>;

export const sendMessageInputSchema = z
  .object({
    imageIds: z.array(z.uuid()).max(IMAGE_MAX_COUNT).default([]),
    clientMessageId: z.uuid(),
    content: z.string().trim().max(8000),
  })
  .refine((input) => input.content.length > 0 || input.imageIds.length > 0, "输入文字或添加图片");
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

export const regenerateMessageInputSchema = z.object({
  messageId: z.uuid(),
});
export type RegenerateMessageInput = z.infer<typeof regenerateMessageInputSchema>;

export const chatTurnStatusSchema = z.object({
  activeLeafMessageId: z.uuid().nullable(),
  status: z.enum(["pending", "generating", "idle", "failed"]),
  error: z.string().nullable(),
});
export type ChatTurnStatusDto = z.infer<typeof chatTurnStatusSchema>;
