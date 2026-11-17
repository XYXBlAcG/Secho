import {
  evalNextCaseSchema,
  evalRunDetailSchema,
  evalSubmitRatingInputSchema,
  evalSubmitRatingResultSchema,
  evalSummarySchema,
  evalRunListSchema,
} from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams } from "../parsers.ts";
import { authenticate } from "../session.ts";

const runParamsSchema = z.object({ id: z.uuid() });
const caseParamsSchema = z.object({ id: z.uuid(), caseId: z.uuid() });
const ratingParamsSchema = z.object({ id: z.uuid(), ratingId: z.uuid() });

export function registerEvalRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/eval/runs", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return evalRunListSchema.parse(await context.services.eval.listRuns(user.id));
  });

  app.get("/api/eval/runs/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, runParamsSchema);
    return evalRunDetailSchema.parse(await context.services.eval.getRun(user.id, id));
  });

  app.get("/api/eval/runs/:id/next", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, runParamsSchema);
    const next = await context.services.eval.nextCase(user.id, id);
    if (next === null) return reply.code(204).send();
    return evalNextCaseSchema.parse(next);
  });

  app.post("/api/eval/runs/:id/cases/:caseId/ratings", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, caseId } = parseParams(request, caseParamsSchema);
    const input = parseBody(request, evalSubmitRatingInputSchema);
    return evalSubmitRatingResultSchema.parse(
      await context.services.eval.submitRating(user.id, id, caseId, input),
    );
  });

  app.post("/api/eval/runs/:id/ratings/:ratingId/revoke", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, ratingId } = parseParams(request, ratingParamsSchema);
    await context.services.eval.revokeRating(user.id, id, ratingId);
    return reply.code(204).send();
  });

  app.get("/api/eval/runs/:id/summary", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, runParamsSchema);
    return evalSummarySchema.parse(await context.services.eval.summary(user.id, id));
  });
}
