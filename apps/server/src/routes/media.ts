import {
  IMAGE_MAX_BYTES,
  createMediaProviderConfigInputSchema,
  generateImageInputSchema,
  generateMediaMessageInputSchema,
  updateMediaProviderConfigInputSchema,
  updateCharacterVisualProfileInputSchema,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { HttpError } from "../http-errors.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const providerParamsSchema = z.object({ id: z.uuid() });
const characterParamsSchema = z.object({ id: z.uuid() });
const referenceImageParamsSchema = z.object({ id: z.uuid(), imageId: z.uuid() });
const mediaAssetParamsSchema = z.object({ id: z.uuid() });
const conversationParamsSchema = z.object({ id: z.uuid() });

export function registerMediaRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/settings/media/providers", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.mediaProviderConfigs.list(user.id);
  });

  app.post("/api/settings/media/providers", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, createMediaProviderConfigInputSchema);
    const config = await context.services.mediaProviderConfigs.create(user.id, input);
    return reply.code(201).send(config);
  });

  app.patch("/api/settings/media/providers/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerParamsSchema);
    const input = parseBody(request, updateMediaProviderConfigInputSchema);
    return context.services.mediaProviderConfigs.update(user.id, id, input);
  });

  app.delete("/api/settings/media/providers/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerParamsSchema);
    await context.services.mediaProviderConfigs.delete(user.id, id);
    return reply.code(204).send();
  });

  app.post("/api/settings/media/providers/:id/activate", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerParamsSchema);
    return context.services.mediaProviderConfigs.activate(user.id, id);
  });

  app.post("/api/settings/media/providers/:id/test", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, providerParamsSchema);
    return context.services.mediaProviderConfigs.test(user.id, id);
  });

  app.get("/api/characters/:id/visual-profile", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.characterVisualProfiles.get(user.id, id);
  });

  app.put("/api/characters/:id/visual-profile", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, updateCharacterVisualProfileInputSchema);
    return context.services.characterVisualProfiles.update(user.id, id, input);
  });

  app.get("/api/characters/:id/reference-images", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.characterVisualProfiles.listReferenceImages(user.id, id);
  });

  app.post(
    "/api/characters/:id/reference-images",
    { bodyLimit: IMAGE_MAX_BYTES },
    async (request, reply) => {
      const user = await authenticate(context, request, reply);
      if (!user) return reply;
      const { id } = parseParams(request, characterParamsSchema);
      const input = parseBody(request, z.instanceof(Buffer));
      const image = await context.services.characterVisualProfiles.uploadReferenceImage(
        user.id,
        id,
        input,
      );
      return reply.code(201).send(image);
    },
  );

  app.get("/api/characters/:id/reference-images/:imageId", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, imageId } = parseParams(request, referenceImageParamsSchema);
    const image = await context.services.characterVisualProfiles.getReferenceImage(
      user.id,
      id,
      imageId,
    );
    if (image === null) throw new HttpError(404, "not_found", "参考图不存在");
    return reply
      .header("cache-control", "no-store")
      .type(image.mediaType)
      .send(Buffer.from(image.data));
  });

  app.delete("/api/characters/:id/reference-images/:imageId", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, imageId } = parseParams(request, referenceImageParamsSchema);
    await context.services.characterVisualProfiles.deleteReferenceImage(user.id, id, imageId);
    return reply.code(204).send();
  });

  app.post("/api/characters/:id/media-images", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, generateImageInputSchema);
    const image = await context.services.mediaGeneration.generateImage(user.id, id, input);
    return reply.code(201).send(image);
  });

  app.post("/api/conversations/:id/media-images", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, conversationParamsSchema);
    const input = parseBody(request, generateMediaMessageInputSchema);
    const message = await context.services.mediaMessages.generateForConversation(
      user.id,
      id,
      input,
    );
    return reply.code(201).send(message);
  });

  app.get("/api/media/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, mediaAssetParamsSchema);
    const asset = await context.services.mediaGeneration.getImage(user.id, id);
    if (asset === null) throw new HttpError(404, "not_found", "图片不存在");
    return reply
      .header("cache-control", "no-store")
      .type(asset.mediaType)
      .send(Buffer.from(asset.data));
  });
}
