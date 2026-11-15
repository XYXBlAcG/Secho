import { fromNodeHeaders } from "better-auth/node";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppContext } from "./context.ts";
import { HttpError } from "./http-errors.ts";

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

export async function requireAdmin(context: AppContext, user: SessionUser): Promise<void> {
  const result = await context.database.pool.query<{ role: string }>(
    "select role from users where id = $1",
    [user.id],
  );
  if (result.rows[0]?.role !== "admin") throw new HttpError(403, "forbidden", "需要管理员权限");
}
