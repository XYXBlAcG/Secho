import { describe, expect, it } from "vitest";
import { compilePersona, curatedAttributes } from "@secho/attributes";
import { characterProfileSchema } from "@secho/contracts";
import { characterCoreSchema } from "@secho/contracts";
import { characterPresets } from "./index.ts";
import { senjougaharaPreset } from "./senjougahara.ts";

describe("senjougaharaPreset", () => {
  it("ships contract-valid core content and a single structured example source", () => {
    expect(characterCoreSchema.safeParse(senjougaharaPreset.core).success).toBe(true);
    expect(senjougaharaPreset.core.exampleDialogue).toBe("");
    expect(senjougaharaPreset.profile?.exampleDialogues.length).toBeGreaterThanOrEqual(5);
  });

  it("identifies the preset and its default address", () => {
    expect(senjougaharaPreset.id).toBe("senjougahara_hitagi");
    expect(senjougaharaPreset.name).toBe("战场原黑仪");
    expect(senjougaharaPreset.nickname).toBe("黑仪");
    expect(senjougaharaPreset.defaultAddress).toBe("阿良良木");
    expect(senjougaharaPreset.tags).toEqual(["毒舌", "傲娇", "文学少女", "怪异", "直球"]);
  });

  it("only weights curated attributes and compiles without dropping any", () => {
    const curatedIds = new Set(curatedAttributes.map((definition) => definition.id));
    const weightIds = Object.keys(senjougaharaPreset.attributeWeights);
    expect(weightIds.length).toBeGreaterThanOrEqual(6);
    expect(weightIds.length).toBeLessThanOrEqual(10);
    expect(weightIds.filter((id) => !curatedIds.has(id))).toEqual([]);

    const plan = compilePersona({
      weights: senjougaharaPreset.attributeWeights,
      definitions: curatedAttributes,
    });
    expect(plan.selections.map((selection) => selection.attributeId).sort()).toEqual(
      weightIds.sort(),
    );
    expect(plan.dropped).toEqual([]);
    expect(plan.conflicts.every((conflict) => conflict.kind === "soft")).toBe(true);
  });

  it("registers itself in the built-in preset list", () => {
    const ids = characterPresets.map((preset) => preset.id);
    expect(ids).toContain("senjougahara_hitagi");
    expect(ids).toContain("banami_ana");
  });
});

describe("senjougaharaPreset deep profile", () => {
  it("ships a valid profile inside the total character budget", () => {
    const profile = senjougaharaPreset.profile;
    if (profile === undefined || profile === null) throw new Error("预设缺少深度资料");
    const result = characterProfileSchema.safeParse(profile);
    expect(result.success).toBe(true);
    expect(profile.longDescription).toBeUndefined();
    expect(profile.stickerPacks).toEqual([]);
  });

  it("covers speech style, relationships, world setting, quirks and examples", () => {
    const profile = senjougaharaPreset.profile;
    if (profile === undefined || profile === null) throw new Error("预设缺少深度资料");
    expect(profile.speechStyle).toContain("阿良良木");
    for (const name of ["阿良良木", "八九寺", "神原", "羽川", "父亲", "母亲"])
      expect(profile.relationships).toContain(name);
    for (const keyword of ["直江津", "怪异", "设定截止"])
      expect(profile.worldSetting).toContain(keyword);
    expect(profile.greetingVariants).toHaveLength(3);
    expect(profile.quirks.length).toBeGreaterThan(0);
    expect(profile.exampleDialogues.length).toBeGreaterThanOrEqual(5);
    expect(profile.exampleDialogues.every((dialogue) => dialogue.user.length > 0)).toBe(true);
  });
});
