import { chatStickerIntentSchema } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { HttpError } from "../http-errors.ts";
import { parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const stickerPreviewParamsSchema = z.object({ id: z.uuid(), intent: chatStickerIntentSchema });

export function registerStickerRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/conversations/:id/stickers/:intent/preview", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const params = parseParams(request, stickerPreviewParamsSchema);
    const preview = await context.services.stickerPreviews.preview(
      user.id,
      params.id,
      params.intent,
    );
    if (preview === null) throw new HttpError(404, "not_found", "没有可用的贴纸素材");
    return reply
      .header("cache-control", "private, max-age=1800")
      .type(preview.mediaType)
      .send(Buffer.from(preview.bytes));
  });
}
