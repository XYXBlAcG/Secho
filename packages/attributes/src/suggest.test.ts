import type { AttributeDefinition } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { suggestAttributeWeights } from "./suggest.ts";

function definition(id: string, zh: string, en?: string): AttributeDefinition {
  return {
    id,
    category: "personality",
    names: en === undefined ? { zh } : { zh, en },
    description: `${zh}的描述`,
    fragments: { behavior: `${zh}的行为` },
    bands: ["一", "二", "三", "四", "五"],
    conflicts: [],
    synergies: [],
    source: "test",
    version: 1,
  };
}

const definitions = [
  definition("tsundere", "傲娇", "tsundere"),
  definition("gentle", "温柔", "gentle"),
  definition("silver_hair", "银发", "silver hair"),
];

describe("suggestAttributeWeights", () => {
  it("weights exact tag matches highest", () => {
    const weights = suggestAttributeWeights({
      text: "",
      tags: ["傲娇", "银发"],
      definitions,
    });
    expect(weights).toEqual({
      tsundere: { weight: 85, locked: false },
      silver_hair: { weight: 85, locked: false },
    });
  });

  it("matches Chinese names mentioned in free text", () => {
    const weights = suggestAttributeWeights({
      text: "她看起来傲娇，但实际很温柔。",
      tags: [],
      definitions,
    });
    expect(weights.tsundere?.weight).toBe(60);
    expect(weights.gentle?.weight).toBe(60);
    expect(weights.silver_hair).toBeUndefined();
  });

  it("matches English tag aliases", () => {
    const weights = suggestAttributeWeights({
      text: "",
      tags: ["Tsundere"],
      definitions,
    });
    expect(weights.tsundere?.weight).toBe(85);
  });

  it("returns an empty record when nothing matches", () => {
    expect(suggestAttributeWeights({ text: "无关内容", tags: ["设定"], definitions })).toEqual({});
  });

  it("caps suggestions and sorts deterministically", () => {
    const weights = suggestAttributeWeights({
      text: "傲娇 温柔 银发",
      tags: [],
      definitions,
      maxSuggestions: 2,
    });
    expect(Object.keys(weights)).toEqual(["gentle", "silver_hair"]);
  });

  it("respects the locked default", () => {
    const weights = suggestAttributeWeights({
      text: "",
      tags: ["傲娇"],
      definitions,
    });
    expect(weights.tsundere?.locked).toBe(false);
  });
});
