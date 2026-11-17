import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EvalService, EvalServiceError } from "./eval-service.ts";
import type { EvalCaseImport, EvalDatasetImport } from "./eval-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER = "owner-1";
const OTHER = "owner-2";

function sample(text: string, label: string): EvalCaseImport["samples"][number] {
  return {
    slot: "A",
    variantLabel: label,
    variantConfig: { stage: label },
    deliveredText: text,
    rawText: text,
  };
}

function evalCase(key: string, character = "黑仪"): EvalCaseImport {
  return {
    caseKey: key,
    characterName: character,
    counterpartName: "阿良良木",
    mode: "companion",
    relationship: "阿良良木",
    prehistory: [{ speaker: "user", text: "今天放学有空吗？" }],
    userMessages: ["那你陪我去书店吧。"],
    acceptableStrategies: ["topic-pivot"],
    factConstraints: [],
    scoringAnchor: null,
    samples: [
      { ...sample("行吧，我陪你去。", "调整前"), slot: "A" },
      { ...sample("可以。你挑书，我负责站着。", "调整后"), slot: "B" },
    ],
  };
}

function dataset(): EvalDatasetImport {
  return {
    title: "测试评测",
    sourceHash: "hash-1",
    dataset: { kind: "test" },
    model: "test-model",
    cases: [evalCase("case-1"), evalCase("case-2", "杏菜")],
  };
}

function setup() {
  const fixture = createCoreFixture();
  const service = new EvalService({
    eval: fixture.repositories.eval,
    ids: { next: () => randomUUID() },
    clock: fixture.clock,
  });
  return { fixture, service };
}

describe("EvalService", () => {
  it("imports a dataset once and hides sample labels in the blind view", async () => {
    const { service } = setup();
    const first = await service.importDataset(OWNER, dataset());
    const second = await service.importDataset(OWNER, dataset());

    expect(first.created).toBe(2);
    expect(second.created).toBe(0);
    expect(second.run.id).toBe(first.run.id);

    const next = await service.nextCase(OWNER, first.run.id);
    expect(next?.progress).toEqual({ total: 2, rated: 0 });
    expect(next?.case.characterName).toBe("黑仪");
    expect(next?.candidates.map((candidate) => candidate.text).sort()).toEqual(
      ["可以。你挑书，我负责站着。", "行吧，我陪你去。"].sort(),
    );
    expect(JSON.stringify(next?.candidates)).not.toContain("调整前");
  });

  it("records a rating once, reveals the variants and tracks progress", async () => {
    const { service } = setup();
    const { run } = await service.importDataset(OWNER, dataset());
    const next = await service.nextCase(OWNER, run.id);
    if (next === null) throw new Error("缺少题目");

    const submitted = await service.submitRating(OWNER, run.id, next.case.caseId, {
      preference: "left",
      tags: ["语气"],
      annotations: [{ sampleId: null, quote: "行吧" }],
      rewrite: null,
    });

    expect(submitted.reveal).toHaveLength(2);
    expect(submitted.reveal.map((reveal) => reveal.variantLabel).sort()).toEqual([
      "调整前",
      "调整后",
    ]);
    await expect(
      service.submitRating(OWNER, run.id, next.case.caseId, {
        preference: "right",
        tags: [],
        annotations: [],
      }),
    ).rejects.toMatchObject({ code: "rating_exists" });

    const after = await service.nextCase(OWNER, run.id);
    expect(after?.progress).toEqual({ total: 2, rated: 1 });
    expect(after?.case.caseId).not.toBe(next.case.caseId);
  });

  it("revokes a rating so the case can be rated again", async () => {
    const { service } = setup();
    const { run } = await service.importDataset(OWNER, dataset());
    const next = await service.nextCase(OWNER, run.id);
    if (next === null) throw new Error("缺少题目");
    const submitted = await service.submitRating(OWNER, run.id, next.case.caseId, {
      preference: "skip",
      tags: [],
      annotations: [],
    });

    await service.revokeRating(OWNER, run.id, submitted.rating.id);

    const after = await service.nextCase(OWNER, run.id);
    expect(after?.case.caseId).toBe(next.case.caseId);
    expect(after?.progress).toEqual({ total: 2, rated: 0 });
  });

  it("summarizes raw preference, tag and score counts per character", async () => {
    const { service } = setup();
    const { run } = await service.importDataset(OWNER, dataset());
    const first = await service.nextCase(OWNER, run.id);
    if (first === null) throw new Error("缺少题目");
    await service.submitRating(OWNER, run.id, first.case.caseId, {
      preference: "left",
      scores: { naturalness: 5, voice: 4 },
      tags: ["语气", "策略"],
      annotations: [],
    });
    const second = await service.nextCase(OWNER, run.id);
    if (second === null) throw new Error("缺少题目");
    await service.submitRating(OWNER, run.id, second.case.caseId, {
      preference: "neither",
      tags: ["事实"],
      annotations: [],
    });

    const summary = await service.summary(OWNER, run.id);

    expect(summary.totalCases).toBe(2);
    expect(summary.ratedCases).toBe(2);
    expect(summary.preferenceCounts.left).toBe(1);
    expect(summary.preferenceCounts.neither).toBe(1);
    expect(summary.tagCounts.语气).toBe(1);
    expect(summary.tagCounts.事实).toBe(1);
    expect(summary.scores.naturalness).toEqual([5]);
    expect(summary.byCharacter).toHaveLength(2);
  });

  it("isolates runs by owner", async () => {
    const { service } = setup();
    const { run } = await service.importDataset(OWNER, dataset());

    await expect(service.getRun(OTHER, run.id)).rejects.toBeInstanceOf(EvalServiceError);
    await expect(service.nextCase(OTHER, run.id)).rejects.toMatchObject({
      code: "run_not_found",
    });
  });
});
