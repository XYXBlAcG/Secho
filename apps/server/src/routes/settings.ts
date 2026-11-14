import { saveLlmSettingsInputSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.ts";
import { parseBody } from "../parsers.ts";
import { authenticate } from "../session.ts";

export function registerSettingsRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/settings/llm", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.llmSettings.get(user.id);
  });

  app.put("/api/settings/llm", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, saveLlmSettingsInputSchema);
    return context.services.llmSettings.save(user.id, input);
  });

  app.post("/api/settings/llm/test", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, saveLlmSettingsInputSchema);
    return context.services.llmSettings.test(user.id, input);
  });

  app.delete("/api/settings/llm", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    await context.services.llmSettings.clear(user.id);
    return reply.code(204).send();
  });
}
