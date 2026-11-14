import {
  createCharacterInputSchema,
  previewPersonaInputSchema,
  updateCharacterVersionInputSchema,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const characterParamsSchema = z.object({ id: z.uuid() });
const characterVersionParamsSchema = z.object({ id: z.uuid(), versionId: z.uuid() });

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

  app.get("/api/characters/:id/versions", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.characters.listVersions(user.id, id);
  });

  app.post("/api/characters/:id/versions", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, updateCharacterVersionInputSchema);
    const character = await context.services.characters.createVersion(user.id, id, input);
    return reply.code(201).send(character);
  });

  app.post("/api/characters/:id/versions/:versionId/activate", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, versionId } = parseParams(request, characterVersionParamsSchema);
    return context.services.characters.activateVersion(user.id, id, versionId);
  });

  app.post("/api/characters/:id/preview", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, previewPersonaInputSchema);
    return context.services.preview.preview(user.id, id, input);
  });
}
