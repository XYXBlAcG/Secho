import {
  proactiveFeedbackInputSchema,
  updateProactivePreferencesInputSchema,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams, parseQuery } from "../parsers.ts";
import { authenticate } from "../session.ts";

const characterParamsSchema = z.object({ id: z.uuid() });
const messageParamsSchema = z.object({ id: z.uuid() });
const triggerListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function registerProactiveRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/characters/:id/proactive-preferences", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.proactivePreferences.get(user.id, id);
  });

  app.put("/api/characters/:id/proactive-preferences", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, updateProactivePreferencesInputSchema);
    return context.services.proactivePreferences.update(user.id, id, input);
  });

  app.get("/api/characters/:id/proactive-triggers", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const { limit } = parseQuery(request, triggerListQuerySchema);
    return context.services.proactiveFeedback.listTriggers(user.id, id, limit);
  });

  app.post("/api/messages/:id/proactive-feedback", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, messageParamsSchema);
    const input = parseBody(request, proactiveFeedbackInputSchema);
    const feedback = await context.services.proactiveFeedback.submitFeedback(user.id, id, input);
    return reply.code(201).send(feedback);
  });
}
