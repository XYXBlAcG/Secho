import { createCharacterInputSchema } from "@chatbot/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const characterParamsSchema = z.object({ id: z.uuid() });

export function registerCharacterRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/characters", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.characters.list(user.id);
  });

  app.post("/api/characters", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, createCharacterInputSchema);
    const character = await context.services.characters.create(user.id, input);
    return reply.code(201).send(character);
  });

  app.get("/api/characters/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.characters.get(user.id, id);
  });
}
