import { updateMemoryInputSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams, parseQuery } from "../parsers.ts";
import { authenticate } from "../session.ts";

const memoryListQuerySchema = z.object({ characterId: z.uuid() });
const memoryParamsSchema = z.object({ id: z.uuid() });

export function registerMemoryRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/memories", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { characterId } = parseQuery(request, memoryListQuerySchema);
    return context.services.memory.list(user.id, characterId);
  });

  app.patch("/api/memories/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, memoryParamsSchema);
    const input = parseBody(request, updateMemoryInputSchema);
    return context.services.memory.update(user.id, id, input);
  });

  app.delete("/api/memories/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, memoryParamsSchema);
    await context.services.memory.remove(user.id, id);
    return reply.code(204).send();
  });
}
