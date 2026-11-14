import { fromNodeHeaders } from "better-auth/node";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppContext } from "./context.ts";

export interface SessionUser {
  id: string;
}

export async function authenticate(
  context: AppContext,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<SessionUser | null> {
  const session = await context.auth.api.getSession({
    headers: fromNodeHeaders(request.headers),
  });
  if (!session) {
    await reply.code(401).send({ code: "unauthorized", message: "请先登录" });
    return null;
  }
  return { id: session.user.id };
}
