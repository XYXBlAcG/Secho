import { IMAGE_MAX_BYTES, saveSearchSettingsSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

export function registerChatCapabilityRoutes(app: FastifyInstance, context: AppContext): void {
  app.addContentTypeParser(
    ["image/jpeg", "image/png", "image/webp"],
    { parseAs: "buffer", bodyLimit: IMAGE_MAX_BYTES },
    (_request, body, done) => done(null, body),
  );
  app.post(
    "/api/conversations/:id/images",
    { bodyLimit: IMAGE_MAX_BYTES },
    async (request, reply) => {
      const user = await authenticate(context, request, reply);
      if (!user) return reply;
      const { id } = parseParams(request, z.object({ id: z.uuid() }));
      const input = parseBody(request, z.instanceof(Buffer));
      return reply.code(201).send(await context.services.attachments.upload(user.id, id, input));
    },
  );
  app.get("/api/images/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, z.object({ id: z.uuid() }));
    const image = await context.services.attachments.get(user.id, id);
    return reply
      .header("cache-control", "no-store")
      .type(image.mediaType)
      .send(Buffer.from(image.data));
  });
  app.get("/api/settings/search", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.search.getSettings(user.id);
  });
  app.put("/api/settings/search", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.search.saveSettings(
      user.id,
      parseBody(request, saveSearchSettingsSchema),
    );
  });
  app.post("/api/settings/search/test", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.search.test(user.id);
  });
}
