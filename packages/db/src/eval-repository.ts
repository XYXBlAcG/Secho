import type { EvalCase, EvalRating, EvalRepository, EvalRun, EvalSample } from "@secho/core";
import { and, asc, eq } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { evalCases, evalRatings, evalRuns, evalSamples } from "./schema/index.ts";

type EvalRunRow = typeof evalRuns.$inferSelect;
type EvalCaseRow = typeof evalCases.$inferSelect;
type EvalSampleRow = typeof evalSamples.$inferSelect;
type EvalRatingRow = typeof evalRatings.$inferSelect;

function toRun(row: EvalRunRow): EvalRun {
  return {
    id: row.id,
    ownerId: row.ownerId,
    title: row.title,
    source: row.source,
    status: row.status,
    sourceHash: row.sourceHash,
    dataset: row.dataset,
    model: row.model,
    createdAt: row.createdAt,
  };
}

function toCase(row: EvalCaseRow): EvalCase {
  return {
    id: row.id,
    runId: row.runId,
    caseKey: row.caseKey,
    characterName: row.characterName,
    counterpartName: row.counterpartName,
    mode: row.mode,
    relationship: row.relationship,
    prehistory: row.prehistory,
    userMessages: row.userMessages,
    acceptableStrategies: row.acceptableStrategies,
    factConstraints: row.factConstraints,
    scoringAnchor: row.scoringAnchor,
    blindOrder: row.blindOrder,
    orderIndex: row.orderIndex,
    createdAt: row.createdAt,
  };
}

function toSample(row: EvalSampleRow): EvalSample {
  return {
    id: row.id,
    runId: row.runId,
    caseId: row.caseId,
    slot: row.slot,
    variantLabel: row.variantLabel,
    variantConfig: row.variantConfig,
    deliveredText: row.deliveredText,
    rawText: row.rawText,
    internalPolicy: row.internalPolicy ?? null,
    meta: row.meta,
    createdAt: row.createdAt,
  };
}

function toRating(row: EvalRatingRow): EvalRating {
  return {
    id: row.id,
    runId: row.runId,
    caseId: row.caseId,
    reviewerId: row.reviewerId,
    preference: row.preference,
    scores: row.scores ?? null,
    tags: row.tags,
    annotations: row.annotations,
    rewrite: row.rewrite,
    status: row.status,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  };
}

export class PostgresEvalRepository implements EvalRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async createRun(run: EvalRun): Promise<EvalRun> {
    const rows = await this.db
      .insert(evalRuns)
      .values({
        id: run.id,
        ownerId: run.ownerId,
        title: run.title,
        source: run.source,
        status: run.status,
        sourceHash: run.sourceHash,
        dataset: run.dataset,
        model: run.model,
        createdAt: run.createdAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("创建评测运行失败");
    return toRun(row);
  }

  async findRun(runId: string): Promise<EvalRun | null> {
    const rows = await this.db.select().from(evalRuns).where(eq(evalRuns.id, runId)).limit(1);
    const row = rows[0];
    return row ? toRun(row) : null;
  }

  async findRunBySourceHash(ownerId: string, sourceHash: string): Promise<EvalRun | null> {
    const rows = await this.db
      .select()
      .from(evalRuns)
      .where(and(eq(evalRuns.ownerId, ownerId), eq(evalRuns.sourceHash, sourceHash)))
      .limit(1);
    const row = rows[0];
    return row ? toRun(row) : null;
  }

  async listRuns(ownerId: string): Promise<EvalRun[]> {
    const rows = await this.db
      .select()
      .from(evalRuns)
      .where(eq(evalRuns.ownerId, ownerId))
      .orderBy(asc(evalRuns.createdAt));
    return rows.map(toRun);
  }

  async closeRun(runId: string): Promise<EvalRun | null> {
    const rows = await this.db
      .update(evalRuns)
      .set({ status: "closed" })
      .where(eq(evalRuns.id, runId))
      .returning();
    const row = rows[0];
    return row ? toRun(row) : null;
  }

  async insertCase(record: EvalCase): Promise<EvalCase> {
    const rows = await this.db
      .insert(evalCases)
      .values({
        id: record.id,
        runId: record.runId,
        caseKey: record.caseKey,
        characterName: record.characterName,
        counterpartName: record.counterpartName,
        mode: record.mode,
        relationship: record.relationship,
        prehistory: record.prehistory,
        userMessages: record.userMessages,
        acceptableStrategies: record.acceptableStrategies,
        factConstraints: record.factConstraints,
        scoringAnchor: record.scoringAnchor,
        blindOrder: record.blindOrder,
        orderIndex: record.orderIndex,
        createdAt: record.createdAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("创建评测题目失败");
    return toCase(row);
  }

  async findCase(caseId: string): Promise<EvalCase | null> {
    const rows = await this.db.select().from(evalCases).where(eq(evalCases.id, caseId)).limit(1);
    const row = rows[0];
    return row ? toCase(row) : null;
  }

  async findCaseByKey(runId: string, caseKey: string): Promise<EvalCase | null> {
    const rows = await this.db
      .select()
      .from(evalCases)
      .where(and(eq(evalCases.runId, runId), eq(evalCases.caseKey, caseKey)))
      .limit(1);
    const row = rows[0];
    return row ? toCase(row) : null;
  }

  async listCases(runId: string): Promise<EvalCase[]> {
    const rows = await this.db
      .select()
      .from(evalCases)
      .where(eq(evalCases.runId, runId))
      .orderBy(asc(evalCases.orderIndex));
    return rows.map(toCase);
  }

  async insertSamples(samples: readonly EvalSample[]): Promise<void> {
    if (samples.length === 0) return;
    await this.db.insert(evalSamples).values(
      samples.map((sample) => ({
        id: sample.id,
        runId: sample.runId,
        caseId: sample.caseId,
        slot: sample.slot,
        variantLabel: sample.variantLabel,
        variantConfig: sample.variantConfig,
        deliveredText: sample.deliveredText,
        rawText: sample.rawText,
        internalPolicy: sample.internalPolicy,
        meta: sample.meta,
        createdAt: sample.createdAt,
      })),
    );
  }

  async listSamples(runId: string): Promise<EvalSample[]> {
    const rows = await this.db
      .select()
      .from(evalSamples)
      .where(eq(evalSamples.runId, runId))
      .orderBy(asc(evalSamples.createdAt));
    return rows.map(toSample);
  }

  async listCaseSamples(caseId: string): Promise<EvalSample[]> {
    const rows = await this.db
      .select()
      .from(evalSamples)
      .where(eq(evalSamples.caseId, caseId))
      .orderBy(asc(evalSamples.slot));
    return rows.map(toSample);
  }

  async findActiveRating(caseId: string, reviewerId: string): Promise<EvalRating | null> {
    const rows = await this.db
      .select()
      .from(evalRatings)
      .where(
        and(
          eq(evalRatings.caseId, caseId),
          eq(evalRatings.reviewerId, reviewerId),
          eq(evalRatings.status, "active"),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toRating(row) : null;
  }

  async listRatings(runId: string, reviewerId: string): Promise<EvalRating[]> {
    const rows = await this.db
      .select()
      .from(evalRatings)
      .where(and(eq(evalRatings.runId, runId), eq(evalRatings.reviewerId, reviewerId)))
      .orderBy(asc(evalRatings.createdAt));
    return rows.map(toRating);
  }

  async insertRating(rating: EvalRating): Promise<EvalRating> {
    const rows = await this.db
      .insert(evalRatings)
      .values({
        id: rating.id,
        runId: rating.runId,
        caseId: rating.caseId,
        reviewerId: rating.reviewerId,
        preference: rating.preference,
        scores: rating.scores,
        tags: rating.tags,
        annotations: rating.annotations,
        rewrite: rating.rewrite,
        status: rating.status,
        createdAt: rating.createdAt,
        revokedAt: rating.revokedAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存评分失败");
    return toRating(row);
  }

  async revokeRating(
    ownerId: string,
    runId: string,
    ratingId: string,
    revokedAt: Date,
  ): Promise<EvalRating | null> {
    const rows = await this.db
      .update(evalRatings)
      .set({ status: "revoked", revokedAt })
      .where(
        and(
          eq(evalRatings.id, ratingId),
          eq(evalRatings.runId, runId),
          eq(evalRatings.reviewerId, ownerId),
          eq(evalRatings.status, "active"),
        ),
      )
      .returning();
    const row = rows[0];
    return row ? toRating(row) : null;
  }
}
