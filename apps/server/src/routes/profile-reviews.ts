import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseParams, parseQuery } from "../parsers.ts";
import { authenticate } from "../session.ts";

const querySchema = z.object({ characterId: z.uuid() });
const paramsSchema = z.object({ id: z.uuid() });

export function registerProfileReviewRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/profile-reviews", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { characterId } = parseQuery(request, querySchema);
    return context.services.profileReviews.listPending(user.id, characterId);
  });

  app.post("/api/profile-reviews/:id/accept", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, paramsSchema);
    return context.services.profileReviews.review(user.id, id, "accept");
  });

  app.post("/api/profile-reviews/:id/dismiss", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, paramsSchema);
    return context.services.profileReviews.review(user.id, id, "dismiss");
  });
}
