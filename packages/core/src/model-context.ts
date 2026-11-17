import {
  IMAGE_MAX_COUNT,
  LLM_IMAGE_INPUT_TOKENS,
  type LlmContentPart,
  type LlmMessage,
} from "@secho/contracts";
import type { Message } from "./entities.ts";
import type { AttachmentRepository } from "./ports.ts";
import { ChatServiceError } from "./errors.ts";

export async function buildModelContext(
  messages: readonly Message[],
  attachments: AttachmentRepository,
  ownerId: string,
): Promise<LlmMessage[]> {
  const selectedIds = new Set(
    messages
      .flatMap((message) => message.attachments ?? [])
      .slice(-IMAGE_MAX_COUNT)
      .map((image) => image.id),
  );
  const result: LlmMessage[] = [];
  for (const message of messages) {
    if (message.senderType !== "user") {
      result.push({ role: "assistant", content: message.content });
      continue;
    }
    const parts: LlmContentPart[] = message.content
      ? [{ type: "text", text: message.content }]
      : [];
    for (const info of message.attachments ?? []) {
      if (!selectedIds.has(info.id)) {
        parts.push({ type: "text", text: "此条历史消息的图片未随本次输入提供。" });
        continue;
      }
      const image = await attachments.find(info.id);
      if (!image || image.ownerId !== ownerId || image.conversationId !== message.conversationId)
        throw new ChatServiceError("invalid_input", "图片不可用");
      parts.push({
        type: "image_url",
        image_url: {
          url: `data:${image.mediaType};base64,${Buffer.from(image.data).toString("base64")}`,
          detail: "auto",
        },
      });
    }
    result.push({ role: "user", content: message.attachments?.length ? parts : message.content });
  }
  return result;
}

export function estimateImageContextTokens(messages: readonly Message[]): number {
  return (
    Math.min(
      IMAGE_MAX_COUNT,
      messages.reduce((sum, message) => sum + (message.attachments?.length ?? 0), 0),
    ) * LLM_IMAGE_INPUT_TOKENS
  );
}
