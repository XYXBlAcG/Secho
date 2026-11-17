import { describe, expect, it } from "vitest";
import {
  dialoguePolicySchema,
  extractDialoguePolicy,
  renderDialoguePolicySummary,
} from "./dialogue-policy.ts";

describe("dialogue policy protocol", () => {
  const policy = dialoguePolicySchema.parse({
    speechActs: ["tease", "seek_intimacy"],
    evidenceMessageIds: ["message-1"],
    strategyId: "deadpan-retort",
    register: "恋人之间的平声",
    sayIntention: false,
    factRefs: ["明天降温"],
  });

  it("strips the trailing policy block from the public reply", () => {
    const raw = `明天降温，多穿点。\n<secho:policy>${JSON.stringify(policy)}</secho:policy>`;
    const extracted = extractDialoguePolicy(raw);

    expect(extracted.text).toBe("明天降温，多穿点。");
    expect(extracted.policy).toEqual(policy);
  });

  it("keeps the reply when the block is absent or malformed", () => {
    expect(extractDialoguePolicy("普通回复")).toEqual({ text: "普通回复", policy: null });
    const malformed = extractDialoguePolicy("回复<secho:policy>不是 JSON</secho:policy>");
    expect(malformed.text).toBe("回复");
    expect(malformed.policy).toBeNull();
  });

  it("renders a compact summary without exposing the raw block", () => {
    const summary = renderDialoguePolicySummary(policy);

    expect(summary).toContain("调侃、求亲近");
    expect(summary).toContain("deadpan-retort");
    expect(summary).toContain("明天降温");
    expect(summary).not.toContain("<secho:policy>");
  });
});
