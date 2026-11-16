import { describe, expect, it } from "vitest";
import { compilePersona, curatedAttributes } from "@secho/attributes";
import { characterProfileSchema } from "@secho/contracts";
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

describe("banamiPreset deep profile", () => {
  it("ships a valid profile inside the total character budget", () => {
    const profile = banamiPreset.profile;
    if (profile === undefined || profile === null) throw new Error("预设缺少深度资料");
    const result = characterProfileSchema.safeParse(profile);
    expect(result.success).toBe(true);
    expect(profile.longDescription).toBeUndefined();
    expect(profile.stickerPacks).toEqual([]);
  });

  it("covers speech style, relationships, world setting, quirks and examples", () => {
    const profile = banamiPreset.profile;
    if (profile === undefined || profile === null) throw new Error("预设缺少深度资料");
    expect(profile.speechStyle).toContain("温水");
    for (const name of [
      "温水",
      "草介",
      "华恋",
      "烧盐",
      "小鞠",
      "白玉莉子",
      "月之木",
      "玉木",
      "小拔",
      "家人",
    ])
      expect(profile.relationships).toContain(name);
    for (const keyword of ["石蕗高中", "文艺部", "丰桥", "设定截止"])
      expect(profile.worldSetting).toContain(keyword);
    expect(profile.quirks.length).toBeGreaterThanOrEqual(8);
    expect(profile.greetingVariants).toHaveLength(3);
    expect(profile.exampleDialogues).toHaveLength(3);
    expect(profile.exampleDialogues.every((dialogue) => dialogue.user.length > 0)).toBe(true);
  });
});
