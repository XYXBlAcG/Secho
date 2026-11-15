import { saveTelegramSettingsInputSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate, requireAdmin } from "../session.ts";

const telegramLinkParamsSchema = z.object({ id: z.uuid() });

export function registerTelegramRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/settings/telegram", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    await requireAdmin(context, user);
    return context.services.telegramSettings.get();
  });

  app.put("/api/settings/telegram", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    await requireAdmin(context, user);
    const input = parseBody(request, saveTelegramSettingsInputSchema);
    return context.services.telegramSettings.save(input, user.id);
  });

  app.delete("/api/settings/telegram", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    await requireAdmin(context, user);
    await context.services.telegramSettings.clear();
    return reply.code(204).send();
  });

  app.get("/api/telegram/links", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.telegramLinks.listLinks(user.id);
  });

  app.post("/api/telegram/bind-code", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return reply.code(201).send(await context.services.telegramLinks.createBindCode(user.id));
  });

  app.delete("/api/telegram/links/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, telegramLinkParamsSchema);
    await context.services.telegramLinks.revoke(user.id, id);
    return reply.code(204).send();
  });
}
