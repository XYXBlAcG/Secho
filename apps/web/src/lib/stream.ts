import { createChatStreamParser, type ChatStreamEvent } from "@chatbot/contracts";
import { ApiError, readApiError } from "./api-error.ts";

export interface StreamHandlers {
  onEvent: (event: ChatStreamEvent) => void;
  signal?: AbortSignal | undefined;
}

export async function streamChat(
  path: string,
  body: unknown,
  handlers: StreamHandlers,
): Promise<void> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(handlers.signal ? { signal: handlers.signal } : {}),
  });
  if (!response.ok) throw await readApiError(response);
  if (!response.body) throw new ApiError(response.status, "internal", "响应流不可用");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parse = createChatStreamParser();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      for (const event of parse(decoder.decode(chunk.value, { stream: true }))) {
        handlers.onEvent(event);
      }
    }
    const tail = decoder.decode();
    if (tail.length > 0) {
      for (const event of parse(tail)) handlers.onEvent(event);
    }
  } finally {
    reader.releaseLock();
  }
}
