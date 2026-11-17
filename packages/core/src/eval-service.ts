import {
  evalNextCaseSchema,
  evalPreferenceSchema,
  evalRatingTagSchema,
  evalRunDetailSchema,
  evalRunSchema,
  evalSubmitRatingResultSchema,
  evalSummarySchema,
} from "@secho/contracts";
import type {
  EvalCaseContext,
  EvalNextCaseDto,
  EvalPreference,
  EvalRatingDto,
  EvalRatingTag,
  EvalRunDetailDto,
  EvalRunDto,
  EvalSampleReveal,
  EvalSubmitRatingInput,
  EvalSubmitRatingResult,
  EvalSummaryDto,
} from "@secho/contracts";
import type { EvalCase, EvalRating, EvalRun, EvalSample } from "./entities.ts";
import type { Clock, EvalRepository, IdGenerator } from "./ports.ts";

export type EvalServiceErrorCode =
  "run_not_found" | "case_not_found" | "rating_exists" | "rating_not_found" | "case_incomplete";

export class EvalServiceError extends Error {
  readonly code: EvalServiceErrorCode;

  constructor(code: EvalServiceErrorCode, message: string) {
    super(message);
    this.name = "EvalServiceError";
    this.code = code;
  }
}

export interface EvalSampleImport {
  slot: "A" | "B";
  variantLabel: string;
  variantConfig: Record<string, unknown>;
  deliveredText: string;
  rawText: string;
  internalPolicy?: unknown;
  meta?: Record<string, unknown>;
}

export interface EvalCaseImport {
  caseKey: string;
  characterName: string;
  counterpartName: string | null;
  mode: "companion" | "work" | null;
  relationship: string | null;
  prehistory: Array<{ speaker: "user" | "character"; text: string }>;
  userMessages: string[];
  acceptableStrategies: string[];
  factConstraints: string[];
  scoringAnchor: string | null;
  samples: [EvalSampleImport, EvalSampleImport];
}

export interface EvalDatasetImport {
  title: string;
  sourceHash: string;
  dataset: Record<string, unknown>;
  model: string | null;
  cases: EvalCaseImport[];
}

export interface EvalServiceDependencies {
  eval: EvalRepository;
  ids: IdGenerator;
  clock: Clock;
}

const PREFERENCE_KEYS = evalPreferenceSchema.options;
const TAG_KEYS = evalRatingTagSchema.options;

function emptyPreferenceCounts(): Record<EvalPreference, number> {
  return Object.fromEntries(PREFERENCE_KEYS.map((key) => [key, 0])) as Record<
    EvalPreference,
    number
  >;
}

function emptyTagCounts(): Record<EvalRatingTag, number> {
  return Object.fromEntries(TAG_KEYS.map((key) => [key, 0])) as Record<EvalRatingTag, number>;
}

function toRunDto(run: EvalRun, caseCount: number): EvalRunDto {
  return evalRunSchema.parse({
    id: run.id,
    title: run.title,
    source: run.source,
    status: run.status,
    sourceHash: run.sourceHash,
    dataset: run.dataset,
    model: run.model,
    caseCount,
    createdAt: run.createdAt.toISOString(),
  });
}

function toRatingDto(rating: EvalRating): EvalRatingDto {
  return {
    id: rating.id,
    caseId: rating.caseId,
    preference: rating.preference,
    scores: rating.scores,
    tags: rating.tags,
    annotations: rating.annotations,
    rewrite: rating.rewrite,
    createdAt: rating.createdAt.toISOString(),
    revokedAt: rating.revokedAt === null ? null : rating.revokedAt.toISOString(),
  };
}

function toCaseContext(evalCase: EvalCase): EvalCaseContext {
  return {
    caseId: evalCase.id,
    characterName: evalCase.characterName,
    counterpartName: evalCase.counterpartName,
    mode: evalCase.mode,
    relationship: evalCase.relationship,
    prehistory: evalCase.prehistory,
    userMessages: evalCase.userMessages,
    acceptableStrategies: evalCase.acceptableStrategies,
    factConstraints: evalCase.factConstraints,
    scoringAnchor: evalCase.scoringAnchor,
    orderIndex: evalCase.orderIndex,
  };
}

function toReveal(sample: EvalSample): EvalSampleReveal {
  return {
    sampleId: sample.id,
    slot: sample.slot,
    variantLabel: sample.variantLabel,
    variantConfig: sample.variantConfig,
    deliveredText: sample.deliveredText,
    rawText: sample.rawText,
    internalPolicy: sample.internalPolicy,
    meta: sample.meta,
  };
}

export class EvalService {
  private readonly deps: EvalServiceDependencies;

  constructor(deps: EvalServiceDependencies) {
    this.deps = deps;
  }

  async listRuns(ownerId: string): Promise<EvalRunDto[]> {
    const runs = await this.deps.eval.listRuns(ownerId);
    return Promise.all(runs.map(async (run) => this.toRunDto(run)));
  }

  async createRun(
    ownerId: string,
    input: Omit<EvalDatasetImport, "cases">,
  ): Promise<{ run: EvalRunDto; imported: number }> {
    const existing = await this.deps.eval.findRunBySourceHash(ownerId, input.sourceHash);
    if (existing !== null) return { run: await this.toRunDto(existing), imported: 0 };
    const run = await this.deps.eval.createRun({
      id: this.deps.ids.next(),
      ownerId,
      title: input.title,
      source: "imported",
      status: "active",
      sourceHash: input.sourceHash,
      dataset: input.dataset,
      model: input.model,
      createdAt: this.deps.clock.now(),
    });
    return { run: await this.toRunDto(run), imported: 0 };
  }

  async importDataset(
    ownerId: string,
    input: EvalDatasetImport,
  ): Promise<{ run: EvalRunDto; created: number }> {
    const existing = await this.deps.eval.findRunBySourceHash(ownerId, input.sourceHash);
    const run =
      existing ??
      (await this.deps.eval.createRun({
        id: this.deps.ids.next(),
        ownerId,
        title: input.title,
        source: "imported",
        status: "active",
        sourceHash: input.sourceHash,
        dataset: input.dataset,
        model: input.model,
        createdAt: this.deps.clock.now(),
      }));
    let created = 0;
    for (const [index, item] of input.cases.entries()) {
      if ((await this.deps.eval.findCaseByKey(run.id, item.caseKey)) !== null) continue;
      const now = this.deps.clock.now();
      const evalCase = await this.deps.eval.insertCase({
        id: this.deps.ids.next(),
        runId: run.id,
        caseKey: item.caseKey,
        characterName: item.characterName,
        counterpartName: item.counterpartName,
        mode: item.mode,
        relationship: item.relationship,
        prehistory: item.prehistory,
        userMessages: item.userMessages,
        acceptableStrategies: item.acceptableStrategies,
        factConstraints: item.factConstraints,
        scoringAnchor: item.scoringAnchor,
        blindOrder: this.blindOrder(item.caseKey),
        orderIndex: index,
        createdAt: now,
      });
      await this.deps.eval.insertSamples(
        item.samples.map((sample) => ({
          id: this.deps.ids.next(),
          runId: run.id,
          caseId: evalCase.id,
          slot: sample.slot,
          variantLabel: sample.variantLabel,
          variantConfig: sample.variantConfig,
          deliveredText: sample.deliveredText,
          rawText: sample.rawText,
          internalPolicy: sample.internalPolicy ?? null,
          meta: sample.meta ?? {},
          createdAt: now,
        })),
      );
      created += 1;
    }
    return { run: await this.toRunDto(run), created };
  }

  async getRun(ownerId: string, runId: string): Promise<EvalRunDetailDto> {
    const run = await this.requireRun(ownerId, runId);
    const [cases, ratings] = await Promise.all([
      this.deps.eval.listCases(run.id),
      this.deps.eval.listRatings(run.id, ownerId),
    ]);
    const active = ratings.filter((rating) => rating.status === "active");
    return evalRunDetailSchema.parse({
      run: toRunDto(run, cases.length),
      progress: { total: cases.length, rated: active.length },
      ratings: ratings.map(toRatingDto),
    });
  }

  async nextCase(ownerId: string, runId: string): Promise<EvalNextCaseDto | null> {
    const run = await this.requireRun(ownerId, runId);
    const cases = await this.deps.eval.listCases(run.id);
    const ratings = await this.deps.eval.listRatings(run.id, ownerId);
    const ratedCaseIds = new Set(
      ratings.filter((rating) => rating.status === "active").map((rating) => rating.caseId),
    );
    const pending = cases.find((item) => !ratedCaseIds.has(item.id));
    if (pending === undefined) return null;
    const samples = await this.deps.eval.listCaseSamples(pending.id);
    if (samples.length !== 2) throw new EvalServiceError("case_incomplete", "评测题目缺少候选");
    const ordered = pending.blindOrder === "AB" ? samples : [...samples].reverse();
    const candidates = ordered.map((sample) => ({
      sampleId: sample.id,
      text: sample.deliveredText,
    }));
    return evalNextCaseSchema.parse({
      run: toRunDto(run, cases.length),
      progress: { total: cases.length, rated: ratedCaseIds.size },
      case: toCaseContext(pending),
      candidates,
    });
  }

  async submitRating(
    ownerId: string,
    runId: string,
    caseId: string,
    input: EvalSubmitRatingInput,
  ): Promise<EvalSubmitRatingResult> {
    const run = await this.requireRun(ownerId, runId);
    const evalCase = await this.deps.eval.findCase(caseId);
    if (evalCase === null || evalCase.runId !== run.id)
      throw new EvalServiceError("case_not_found", "评测题目不存在");
    if ((await this.deps.eval.findActiveRating(caseId, ownerId)) !== null)
      throw new EvalServiceError("rating_exists", "这道题已经评分，请先撤销上一条评分");
    const samples = await this.deps.eval.listCaseSamples(caseId);
    if (samples.length !== 2) throw new EvalServiceError("case_incomplete", "评测题目缺少候选");
    const now = this.deps.clock.now();
    const rating = await this.deps.eval.insertRating({
      id: this.deps.ids.next(),
      runId: run.id,
      caseId,
      reviewerId: ownerId,
      preference: input.preference,
      scores: input.scores ?? null,
      tags: input.tags ?? [],
      annotations: input.annotations ?? [],
      rewrite: input.rewrite ?? null,
      status: "active",
      createdAt: now,
      revokedAt: null,
    });
    const ordered = evalCase.blindOrder === "AB" ? samples : [...samples].reverse();
    return evalSubmitRatingResultSchema.parse({
      rating: toRatingDto(rating),
      reveal: ordered.map(toReveal),
    });
  }

  async revokeRating(ownerId: string, runId: string, ratingId: string): Promise<void> {
    await this.requireRun(ownerId, runId);
    const revoked = await this.deps.eval.revokeRating(
      ownerId,
      runId,
      ratingId,
      this.deps.clock.now(),
    );
    if (revoked === null) throw new EvalServiceError("rating_not_found", "评分不存在或已撤销");
  }

  async summary(ownerId: string, runId: string): Promise<EvalSummaryDto> {
    const run = await this.requireRun(ownerId, runId);
    const [cases, ratings, samples] = await Promise.all([
      this.deps.eval.listCases(run.id),
      this.deps.eval.listRatings(run.id, ownerId),
      this.deps.eval.listSamples(run.id),
    ]);
    const active = ratings.filter((rating) => rating.status === "active");
    const preferenceCounts = emptyPreferenceCounts();
    const tagCounts = emptyTagCounts();
    const scores = {
      naturalness: [] as number[],
      voice: [] as number[],
      contextFit: [] as number[],
      grounding: [] as number[],
    };
    const byCharacter = new Map<
      string,
      {
        characterName: string;
        cases: number;
        rated: number;
        preferences: Record<EvalPreference, number>;
      }
    >();
    const casesById = new Map(cases.map((evalCase) => [evalCase.id, evalCase]));
    for (const evalCase of cases) {
      const bucket = byCharacter.get(evalCase.characterName) ?? {
        characterName: evalCase.characterName,
        cases: 0,
        rated: 0,
        preferences: emptyPreferenceCounts(),
      };
      bucket.cases += 1;
      byCharacter.set(evalCase.characterName, bucket);
    }
    for (const rating of active) {
      preferenceCounts[rating.preference] += 1;
      for (const tag of rating.tags) tagCounts[tag] += 1;
      if (rating.scores !== null) {
        for (const key of ["naturalness", "voice", "contextFit", "grounding"] as const) {
          const value = rating.scores[key];
          if (value !== undefined) scores[key].push(value);
        }
      }
      const evalCase = casesById.get(rating.caseId);
      if (evalCase !== undefined) {
        const bucket = byCharacter.get(evalCase.characterName);
        if (bucket !== undefined) {
          bucket.rated += 1;
          bucket.preferences[rating.preference] += 1;
        }
      }
    }
    void samples;
    return evalSummarySchema.parse({
      runId: run.id,
      totalCases: cases.length,
      ratedCases: active.length,
      preferenceCounts,
      tagCounts,
      byCharacter: [...byCharacter.values()].sort((left, right) =>
        left.characterName.localeCompare(right.characterName),
      ),
      scores,
    });
  }

  private async requireRun(ownerId: string, runId: string): Promise<EvalRun> {
    const run = await this.deps.eval.findRun(runId);
    if (run === null || run.ownerId !== ownerId)
      throw new EvalServiceError("run_not_found", "评测运行不存在");
    return run;
  }

  private async toRunDto(run: EvalRun): Promise<EvalRunDto> {
    const cases = await this.deps.eval.listCases(run.id);
    return toRunDto(run, cases.length);
  }

  private blindOrder(caseKey: string): "AB" | "BA" {
    let hash = 0;
    for (const char of caseKey) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
    return hash % 2 === 0 ? "AB" : "BA";
  }
}
