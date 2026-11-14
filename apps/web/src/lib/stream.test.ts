import { encodeChatStreamEvent, type ChatStreamEvent } from "@chatbot/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api-error.ts";
import { streamChat } from "./stream.ts";

const events: ChatStreamEvent[] = [
  {
    type: "message.start",
    messageId: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c11",
    snapshotId: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c12",
  },
  { type: "message.delta", text: "别、别误会，我才不是担心你。" },
  { type: "message.delta", text: "只是顺路而已。" },
  {
    type: "message.done",
    message: {
      id: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c11",
      conversationId: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c13",
      parentId: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c14",
      senderType: "character",
      senderId: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c15",
      content: "别、别误会，我才不是担心你。只是顺路而已。",
      promptSnapshotId: "0199c3f2-9f7a-7c3e-9a55-0b6f0d3a1c12",
      createdAt: "2026-11-14T00:00:00.000Z",
    },
    usage: { inputTokens: 10, outputTokens: 12, latencyMs: 120 },
  },
];

function sseResponse(chunks: readonly Uint8Array[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
}

function stubFetch(
  response: Response,
  onRequest: (url: string, init: RequestInit | undefined) => void,
): void {
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    onRequest(url, init);
    return Promise.resolve(response);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("streamChat", () => {
  it("parses sse frames split across chunks and keeps event order", async () => {
    const payload = events.map((event) => encodeChatStreamEvent(event)).join("");
    const bytes = new TextEncoder().encode(payload);
    const third = Math.floor(bytes.length / 3);
    const requests: { url: string; init: RequestInit | undefined }[] = [];
    stubFetch(
      sseResponse([
        bytes.slice(0, third),
        bytes.slice(third, third * 2 + 1),
        bytes.slice(third * 2 + 1),
      ]),
      (url, init) => {
        requests.push({ url, init });
      },
    );

    const received: ChatStreamEvent[] = [];
    await streamChat(
      "/api/conversations/abc/messages",
      { content: "你好" },
      {
        onEvent: (event) => received.push(event),
      },
    );

    expect(received).toEqual(events);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/api/conversations/abc/messages");
    expect(requests[0]?.init).toMatchObject({
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "你好" }),
    });
  });

  it("throws an ApiError carrying code and message on non 2xx responses", async () => {
    stubFetch(
      new Response(JSON.stringify({ code: "unauthorized", message: "请先登录" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
      () => undefined,
    );

    const onEvent = vi.fn();
    const caught: unknown = await streamChat(
      "/api/conversations/abc/messages",
      { content: "你好" },
      {
        onEvent,
      },
    ).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ status: 401, code: "unauthorized", message: "请先登录" });
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("rejects when the event stream cannot be read", async () => {
    stubFetch(new Response(null, { status: 200 }), () => undefined);

    const caught: unknown = await streamChat(
      "/api/conversations/abc/messages",
      {},
      {
        onEvent: () => undefined,
      },
    ).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ApiError);
  });
});
