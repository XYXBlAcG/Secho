import { describe, expect, it } from "vitest";
import { characterCoreSchema, characterPresetListSchema } from "./characters.ts";

const CORE_LIMITS = {
  description: 20_000,
  personality: 12_000,
  scenario: 8_000,
  firstMessage: 4_000,
  exampleDialogue: 12_000,
} as const;

const EMPTY_CORE = {
  description: "设定",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

describe("characterCoreSchema", () => {
  it("accepts each field at its limit", () => {
    for (const [field, limit] of Object.entries(CORE_LIMITS)) {
      const input = { ...EMPTY_CORE, [field]: "字".repeat(limit) };
      expect(characterCoreSchema.safeParse(input).success).toBe(true);
    }
  });

  it("rejects each field above its limit", () => {
    for (const [field, limit] of Object.entries(CORE_LIMITS)) {
      const input = { ...EMPTY_CORE, [field]: "字".repeat(limit + 1) };
      expect(characterCoreSchema.safeParse(input).success).toBe(false);
    }
  });

  it("defaults the optional fields to empty strings", () => {
    expect(characterCoreSchema.parse({ description: "设定" })).toEqual(EMPTY_CORE);
  });
});

describe("characterPresetListSchema", () => {
  it("accepts presets without a nickname", () => {
    const presets = characterPresetListSchema.parse([
      { id: "p1", name: "示例", nickname: null, description: "描述", tags: ["元气"] },
      { id: "p2", name: "示例二", nickname: "小二", description: "描述", tags: [] },
    ]);
    expect(presets.map((preset) => preset.nickname)).toEqual([null, "小二"]);
  });
});
