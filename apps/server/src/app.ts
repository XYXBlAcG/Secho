import type { AppConfig } from "@secho/config";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { fromNodeHeaders } from "better-auth/node";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "./context.ts";
import { toApiError } from "./http-errors.ts";
import { registerAttributeRoutes } from "./routes/attributes.ts";
import { registerCharacterPresetRoutes } from "./routes/character-presets.ts";
import { registerCharacterRoutes } from "./routes/characters.ts";
import { registerChatCapabilityRoutes } from "./routes/chat-capabilities.ts";
import { registerChatRoutes } from "./routes/chat.ts";
import { registerConversationRoutes } from "./routes/conversations.ts";
import { registerHealthRoutes } from "./routes/health.ts";
import { registerMemoryRoutes } from "./routes/memories.ts";
import { registerProactiveRoutes } from "./routes/proactive.ts";
import { registerProfileReviewRoutes } from "./routes/profile-reviews.ts";
import { registerRelationshipRoutes } from "./routes/relationships.ts";
import { registerSettingsRoutes } from "./routes/settings.ts";
import { registerStickerRoutes } from "./routes/stickers.ts";
import { registerEvalRoutes } from "./routes/eval.ts";
import { registerTelegramRoutes } from "./routes/telegram.ts";
import { registerMediaRoutes } from "./routes/media.ts";
import { registerImageContentTypeParsers } from "./parsers.ts";

export interface BuildAppOptions {
  config: AppConfig;
  context: AppContext;
}

function registerAuthRoutes(app: FastifyInstance, context: AppContext): void {
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    async handler(request, reply) {
      const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
      const init: RequestInit = {
        method: request.method,
        headers: fromNodeHeaders(request.headers),
      };
      if (request.method !== "GET" && request.body !== undefined) {
        init.body = JSON.stringify(request.body);
      }
      const response = await context.auth.handler(new Request(url, init));
      reply.code(response.status);
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) reply.header("set-cookie", cookies);
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() !== "set-cookie") reply.header(key, value);
      });
      const text = await response.text();
      return reply.send(text.length > 0 ? text : null);
    },
  });
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config, context } = options;
  const logger =
    config.nodeEnv === "test"
      ? false
      : {
          level: config.logLevel,
          redact: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
        };
  const app = Fastify({ logger, trustProxy: true });
  await app.register(cors, { origin: config.webOrigins, credentials: true });
  registerImageContentTypeParsers(app);
  registerAuthRoutes(app, context);
  registerHealthRoutes(app, context);
  registerAttributeRoutes(app, context);
  registerCharacterRoutes(app, context);
  registerCharacterPresetRoutes(app, context);
  registerConversationRoutes(app, context);
  registerChatRoutes(app, context);
  registerChatCapabilityRoutes(app, context);
  registerStickerRoutes(app, context);
  registerEvalRoutes(app, context);
  registerSettingsRoutes(app, context);
  registerMediaRoutes(app, context);
  registerTelegramRoutes(app, context);
  registerMemoryRoutes(app, context);
  registerRelationshipRoutes(app, context);
  registerProfileReviewRoutes(app, context);
  registerProactiveRoutes(app, context);

  let serveWeb = false;
  if (config.webDistDir) {
    await app.register(fastifyStatic, { root: config.webDistDir, prefix: "/" });
    serveWeb = true;
  }

  app.setNotFoundHandler((request, reply) => {
    const url = request.raw.url ?? "";
    if (serveWeb && !url.startsWith("/api/")) {
      return reply.type("text/html").sendFile("index.html", { maxAge: 0, immutable: false });
    }
    return reply.code(404).send({ code: "not_found", message: "资源不存在" });
  });

  app.setErrorHandler((error, request, reply) => {
    const { status, body } = toApiError(error);
    if (status >= 500) request.log.error({ err: error }, "request failed");
    return reply.code(status).send(body);
  });

  return app;
}
