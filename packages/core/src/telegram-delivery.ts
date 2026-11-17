import type { ChatDelivery } from "@secho/contracts";
import type { TelegramOutboundMessage } from "./entities.ts";
import type { IdGenerator } from "./ports.ts";

export function splitTelegramText(text: string): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 4096, text.length);
    const boundary = text.charCodeAt(end - 1);
    if (end < text.length && boundary >= 0xd800 && boundary <= 0xdbff) end--;
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

export function buildTelegramReplyMessages(
  delivery: readonly ChatDelivery[],
  input: { chatId: string; now: Date; ids: IdGenerator; conversationId?: string },
): TelegramOutboundMessage[] {
  return delivery.flatMap((part) => {
    const content = [
      { kind: "typing" as const, text: "", at: part.typingAfterMs },
      ...splitTelegramText(part.text).map((text, i) => ({
        kind: "text" as const,
        text,
        at: part.sendAfterMs + i,
      })),
    ];
    return content.map(({ kind, text, at }) => {
      const scheduled = new Date(input.now.getTime() + at);
      return {
        id: input.ids.next(),
        ...(input.conversationId ? { conversationId: input.conversationId } : {}),
        chatId: input.chatId,
        kind,
        text,
        stickerFileId: null,
        replyToMessageId: null,
        status: "pending" as const,
        attempts: 0,
        nextAttemptAt: scheduled,
        lastError: null,
        createdAt: scheduled,
        sentAt: null,
      };
    });
  });
}
