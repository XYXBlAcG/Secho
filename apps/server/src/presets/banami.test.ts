import { describe, expect, it } from "vitest";
import { compilePersona, curatedAttributes } from "@secho/attributes";
import type { CharacterCore } from "@secho/contracts";
import { banamiPreset } from "./banami.ts";

const CORE_LENGTH_RANGES: Array<[keyof CharacterCore, number, number]> = [
  ["description", 1200, 2000],
  ["personality", 800, 1500],
  ["scenario", 300, 600],
  ["firstMessage", 100, 200],
];

describe("banamiPreset", () => {
  it("keeps the designed content lengths and dialogue rounds", () => {
    for (const [field, min, max] of CORE_LENGTH_RANGES) {
      const length = Array.from(banamiPreset.core[field]).length;
      expect(length, `${field} 长度`).toBeGreaterThanOrEqual(min);
      expect(length, `${field} 长度`).toBeLessThanOrEqual(max);
    }
    const rounds = banamiPreset.core.exampleDialogue.match(/^用户：/gm)?.length ?? 0;
    expect(rounds).toBeGreaterThanOrEqual(3);
    expect(rounds).toBeLessThanOrEqual(5);
  });

  it("only weights curated attributes and compiles without conflicts", () => {
    const curatedIds = new Set(curatedAttributes.map((definition) => definition.id));
    const weightIds = Object.keys(banamiPreset.attributeWeights);
    expect(weightIds.length).toBeGreaterThanOrEqual(6);
    expect(weightIds.length).toBeLessThanOrEqual(10);
    expect(weightIds.filter((id) => !curatedIds.has(id))).toEqual([]);

    const plan = compilePersona({
      weights: banamiPreset.attributeWeights,
      definitions: curatedAttributes,
    });
    expect(plan.selections.map((selection) => selection.attributeId).sort()).toEqual(
      weightIds.sort(),
    );
    expect(plan.conflicts).toEqual([]);
  });
});
