import { IMAGE_MAX_BYTES } from "@secho/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { HttpError } from "./http-errors.ts";

export function registerImageContentTypeParsers(app: FastifyInstance): void {
  app.addContentTypeParser(
    ["image/jpeg", "image/png", "image/webp"],
    { parseAs: "buffer", bodyLimit: IMAGE_MAX_BYTES },
    (_request, body, done) => done(null, body),
  );
}

export function parseBody<T>(request: FastifyRequest, schema: z.ZodType<T>): T {
  const result = schema.safeParse(request.body);
  if (!result.success)
    throw new HttpError(400, "bad_request", result.error.issues[0]?.message ?? "请求参数无效");
  return result.data;
}

export function parseParams<T>(request: FastifyRequest, schema: z.ZodType<T>): T {
  const result = schema.safeParse(request.params);
  if (!result.success)
    throw new HttpError(400, "bad_request", result.error.issues[0]?.message ?? "路径参数无效");
  return result.data;
}

export function parseQuery<T>(request: FastifyRequest, schema: z.ZodType<T>): T {
  const result = schema.safeParse(request.query);
  if (!result.success)
    throw new HttpError(400, "bad_request", result.error.issues[0]?.message ?? "查询参数无效");
  return result.data;
}

export function notFound(reply: FastifyReply): FastifyReply {
  return reply.code(404).send({ code: "not_found", message: "资源不存在" });
}
