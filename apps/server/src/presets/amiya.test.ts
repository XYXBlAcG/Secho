import { describe, expect, it } from "vitest";
import { characterCoreSchema, characterProfileSchema } from "@secho/contracts";
import { compilePersona, curatedAttributes } from "@secho/attributes";
import { characterPresets } from "./index.ts";

describe("Amiya preset", () => {
  it("ships researched identity, original examples and valid curated attributes", () => {
    const preset = characterPresets.find((preset) => preset.id === "amiya");
    expect(preset).toBeDefined();
    expect(preset!.defaultAddress).toBe("博士");
    expect(characterCoreSchema.safeParse(preset!.core).success).toBe(true);
    expect(characterProfileSchema.safeParse(preset!.profile).success).toBe(true);
    expect(preset!.profile!.exampleDialogues.length).toBeGreaterThanOrEqual(5);
    expect(preset!.core.exampleDialogue).toBe("");
    const plan = compilePersona({
      weights: preset!.attributeWeights,
      definitions: curatedAttributes,
    });
    expect(plan.selections).toHaveLength(Object.keys(preset!.attributeWeights).length);
    expect(plan.conflicts).toEqual([]);
  });
});
