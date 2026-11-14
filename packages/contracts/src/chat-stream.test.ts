import { describe, expect, it } from "vitest";
import {
  chatStreamEventSchema,
  createChatStreamParser,
  encodeChatStreamEvent,
  type ChatStreamEvent,
} from "./chat-stream.ts";

const messageId = "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c11";
const snapshotId = "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c12";
const conversationId = "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c13";

const events: ChatStreamEvent[] = [
  { type: "message.start", messageId, snapshotId },
  { type: "message.delta", text: "你好" },
  {
    type: "message.done",
    message: {
      id: messageId,
      conversationId,
      parentId: null,
      senderType: "character",
      senderId: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c14",
      content: "你好",
      promptSnapshotId: snapshotId,
      createdAt: "2026-11-14T00:00:00.000Z",
    },
    usage: { inputTokens: 10, outputTokens: 2, latencyMs: 120 },
  },
  { type: "error", code: "llm_failed", message: "模型调用失败" },
];

describe("chat stream wire format", () => {
  it("round trips events through the sse parser", () => {
    const parse = createChatStreamParser();
    const payload = events.map((event) => encodeChatStreamEvent(event)).join("");
    const parsed = payload
      .split(/(?<=\n\n)/)
      .flatMap((chunk) => parse(chunk));
    expect(parsed).toEqual(events);
  });

  it("buffers partial frames across chunks", () => {
    const parse = createChatStreamParser();
    const encoded = encodeChatStreamEvent(events[1]!);
    const first = parse(encoded.slice(0, 10));
    const second = parse(encoded.slice(10));
    expect(first).toEqual([]);
    expect(second).toEqual([events[1]]);
  });

  it("rejects unknown event types", () => {
    expect(() => chatStreamEventSchema.parse({ type: "unknown" })).toThrow();
  });
});
