import { createConversationInputSchema, switchActiveLeafInputSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const conversationParamsSchema = z.object({ id: z.uuid() });
const messageParamsSchema = z.object({ id: z.uuid(), messageId: z.uuid() });

export function registerConversationRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/conversations", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.conversations.list(user.id);
  });

  app.post("/api/conversations", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, createConversationInputSchema);
    const conversation = await context.services.conversations.create(user.id, input);
    return reply.code(201).send(conversation);
  });

  app.get("/api/conversations/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    return context.services.conversations.get(user.id, id);
  });

  app.get("/api/conversations/:id/messages", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    return context.services.conversations.listMessages(user.id, id);
  });

  app.get("/api/conversations/:id/messages/:messageId/snapshot", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, messageId } = parseParams(request, messageParamsSchema);
    return context.services.conversations.getMessageSnapshot(user.id, id, messageId);
  });

  app.get("/api/conversations/:id/messages/:messageId/branches", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, messageId } = parseParams(request, messageParamsSchema);
    return context.services.conversations.getMessageBranches(user.id, id, messageId);
  });

  app.post("/api/conversations/:id/active-leaf", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    const input = parseBody(request, switchActiveLeafInputSchema);
    return context.services.conversations.switchActiveLeaf(user.id, id, input);
  });
}
