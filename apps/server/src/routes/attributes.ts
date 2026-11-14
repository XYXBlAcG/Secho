import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.ts";
import { authenticate } from "../session.ts";

export function registerAttributeRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/attributes", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.attributeCatalog;
  });
}
