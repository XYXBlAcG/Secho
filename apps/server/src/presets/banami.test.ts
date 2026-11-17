import { describe, expect, it } from "vitest";
import { compilePersona, curatedAttributes } from "@secho/attributes";
import { characterProfileSchema } from "@secho/contracts";
import { characterCoreSchema } from "@secho/contracts";
import { banamiPreset } from "./banami.ts";

describe("banamiPreset", () => {
  it("ships contract-valid core content and a single structured example source", () => {
    expect(characterCoreSchema.safeParse(banamiPreset.core).success).toBe(true);
    expect(banamiPreset.core.exampleDialogue).toBe("");
    expect(banamiPreset.profile?.exampleDialogues.length).toBeGreaterThanOrEqual(5);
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
    expect(profile.quirks.length).toBeGreaterThan(0);
    expect(profile.greetingVariants).toHaveLength(3);
    expect(profile.exampleDialogues.length).toBeGreaterThanOrEqual(5);
    expect(profile.exampleDialogues.every((dialogue) => dialogue.user.length > 0)).toBe(true);
  });
});

describe("Anna's appetite and messaging", () => {
  it("preserves strong appetite and a bursty cadence", () => {
    expect(banamiPreset.attributeWeights.foodie?.weight).toBeGreaterThanOrEqual(90);
    expect(banamiPreset.profile?.speech?.cadence).toBe("bursty");
  });
});
