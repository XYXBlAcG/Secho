import type { ChatStreamErrorCode, ChatStreamEvent } from "@secho/contracts";
import {
  encodeChatStreamEvent,
  regenerateMessageInputSchema,
  sendMessageInputSchema,
} from "@secho/contracts";
import { ChatServiceError } from "@secho/core";
import type { ChatServiceErrorCode } from "@secho/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const conversationParamsSchema = z.object({ id: z.uuid() });
const HEARTBEAT_INTERVAL_MS = 15000;

type EventFactory = (signal: AbortSignal) => AsyncIterable<ChatStreamEvent>;

function toStreamErrorCode(code: ChatServiceErrorCode): ChatStreamErrorCode {
  switch (code) {
    case "character_not_found":
    case "conversation_not_found":
      return "conversation_not_found";
    case "conversation_busy":
      return "conversation_busy";
    case "invalid_input":
      return "internal";
    case "regenerate_target_invalid":
      return "regenerate_target_invalid";
    case "context_budget_exceeded":
      return "context_budget_exceeded";
    case "version_not_found":
    case "snapshot_not_found":
    case "branch_not_found":
    case "memory_not_found":
    case "telegram_not_configured":
    case "invalid_bind_code":
    case "chat_already_linked":
    case "link_not_found":
    case "message_not_found":
    case "not_proactive_message":
    case "proactive_feedback_exists":
    case "media_provider_missing":
    case "media_not_configured":
    case "media_generation_failed":
    case "media_asset_not_found":
    case "reference_image_not_found":
      return "internal";
  }
}

async function streamReply(
  request: FastifyRequest,
  reply: FastifyReply,
  createEvents: EventFactory,
): Promise<void> {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  raw.flushHeaders();
  raw.socket?.setNoDelay(true);
  const controller = new AbortController();
  let streaming = true;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const stopHeartbeat = () => {
    if (heartbeat === null) return;
    clearInterval(heartbeat);
    heartbeat = null;
  };
  const onClose = () => {
    if (!streaming || raw.writableFinished) return;
    request.log.info("chat stream closed before completion, aborting generation");
    controller.abort();
    stopHeartbeat();
  };
  raw.once("close", onClose);
  heartbeat = setInterval(() => {
    if (!raw.destroyed && !raw.writableEnded) raw.write(": ping\n\n");
  }, HEARTBEAT_INTERVAL_MS);
  const write = (event: ChatStreamEvent) => {
    if (raw.destroyed || raw.writableEnded) return;
    raw.write(encodeChatStreamEvent(event));
  };
  try {
    for await (const event of createEvents(controller.signal)) {
      if (controller.signal.aborted) break;
      write(event);
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      if (error instanceof ChatServiceError) {
        write({ type: "error", code: toStreamErrorCode(error.code), message: error.message });
      } else {
        request.log.error({ err: error }, "chat stream failed");
        write({ type: "error", code: "internal", message: "生成失败，请重试" });
      }
    }
  } finally {
    streaming = false;
    stopHeartbeat();
    raw.off("close", onClose);
    if (!raw.destroyed && !raw.writableEnded) raw.end();
  }
}

export function registerChatRoutes(app: FastifyInstance, context: AppContext): void {
  app.post("/api/conversations/:id/messages", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    const input = parseBody(request, sendMessageInputSchema);
    const message = await context.services.chat.accept({
      ownerId: user.id,
      conversationId: id,
      content: input.content,
      imageIds: input.imageIds,
      inputKey: `web:${input.clientMessageId}`,
    });
    return reply.code(202).send(message);
  });

  app.post("/api/conversations/:id/turn/retry", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    await context.services.chat.retry(user.id, id);
    return reply.code(204).send();
  });

  app.get("/api/conversations/:id/turn", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    return context.services.chat.status(user.id, id);
  });

  app.post("/api/conversations/:id/regenerate", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    const input = parseBody(request, regenerateMessageInputSchema);
    await streamReply(request, reply, (signal) =>
      context.services.chat.regenerate({
        ownerId: user.id,
        conversationId: id,
        messageId: input.messageId,
        signal,
      }),
    );
    return reply;
  });
}
