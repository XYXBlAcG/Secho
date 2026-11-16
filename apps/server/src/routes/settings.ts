import {
  createLlmProviderConfigInputSchema,
  saveLlmSettingsInputSchema,
  updateLlmProviderConfigInputSchema,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const providerConfigParamsSchema = z.object({ id: z.uuid() });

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

  app.get("/api/settings/llm/providers", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.llmProviderConfigs.list(user.id);
  });

  app.post("/api/settings/llm/providers", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, createLlmProviderConfigInputSchema);
    const config = await context.services.llmProviderConfigs.create(user.id, input);
    return reply.code(201).send(config);
  });

  app.patch("/api/settings/llm/providers/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerConfigParamsSchema);
    const input = parseBody(request, updateLlmProviderConfigInputSchema);
    return context.services.llmProviderConfigs.update(user.id, id, input);
  });

  app.delete("/api/settings/llm/providers/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerConfigParamsSchema);
    await context.services.llmProviderConfigs.delete(user.id, id);
    return reply.code(204).send();
  });

  app.post("/api/settings/llm/providers/:id/activate", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerConfigParamsSchema);
    return context.services.llmProviderConfigs.activate(user.id, id);
  });

  app.post("/api/settings/llm/providers/:id/test", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerConfigParamsSchema);
    return context.services.llmProviderConfigs.test(user.id, id);
  });
}
