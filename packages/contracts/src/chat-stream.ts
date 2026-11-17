import { z } from "zod";
import { chatDeliverySchema } from "./chat-delivery.ts";
import { messageSchema } from "./messages.ts";

export const chatStreamUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  latencyMs: z.number().int().nonnegative(),
});
export type ChatStreamUsage = z.infer<typeof chatStreamUsageSchema>;

export const chatStreamErrorCodeSchema = z.enum([
  "conversation_not_found",
  "conversation_busy",
  "regenerate_target_invalid",
  "context_budget_exceeded",
  "llm_failed",
  "aborted",
  "internal",
]);
export type ChatStreamErrorCode = z.infer<typeof chatStreamErrorCodeSchema>;

export const chatStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("message.start"),
    messageId: z.uuid(),
    snapshotId: z.uuid(),
  }),
  z.object({
    type: z.literal("message.delta"),
    text: z.string().min(1),
  }),
  z.object({
    type: z.literal("message.done"),
    message: messageSchema,
    usage: chatStreamUsageSchema,
    delivery: z.array(chatDeliverySchema).optional(),
  }),
  z.object({
    type: z.literal("error"),
    code: chatStreamErrorCodeSchema,
    message: z.string(),
  }),
]);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;

export function encodeChatStreamEvent(event: ChatStreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export function createChatStreamParser(): (chunk: string) => ChatStreamEvent[] {
  let buffer = "";
  return (chunk) => {
    buffer += chunk.replace(/\r\n/g, "\n");
    const events: ChatStreamEvent[] = [];
    for (;;) {
      const boundary = buffer.indexOf("\n\n");
      if (boundary < 0) break;
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .filter((line) => line.length > 0)
        .join("\n");
      if (data.length > 0) events.push(chatStreamEventSchema.parse(JSON.parse(data)));
    }
    return events;
  };
}
