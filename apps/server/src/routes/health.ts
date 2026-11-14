import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.ts";

export function registerHealthRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/health", async () => ({ status: "ok" }));
  app.get("/ready", async (_request, reply) => {
    try {
      await context.ping();
      return { status: "ready" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });
}
