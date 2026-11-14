import { updateRelationshipInputSchema, rollbackPersonaInputSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams, parseQuery } from "../parsers.ts";
import { authenticate } from "../session.ts";

const relationshipQuerySchema = z.object({ characterId: z.uuid() });
const characterParamsSchema = z.object({ id: z.uuid() });

export function registerRelationshipRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/relationships", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { characterId } = parseQuery(request, relationshipQuerySchema);
    return context.services.relationship.get(user.id, characterId);
  });

  app.patch("/api/relationships/:characterId", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { characterId } = parseParams(request, z.object({ characterId: z.uuid() }));
    const input = parseBody(request, updateRelationshipInputSchema);
    return context.services.relationship.setIntent(user.id, characterId, input);
  });

  app.get("/api/characters/:id/persona-state", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.personaEvolution.getState(user.id, id);
  });

  app.post("/api/characters/:id/persona-rollback", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, rollbackPersonaInputSchema);
    return context.services.personaEvolution.rollback(user.id, id, input);
  });
}
