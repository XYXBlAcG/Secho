import { describe, expect, it } from "vitest";
import {
  characterCoreSchema,
  characterPresetListSchema,
  characterProfileSchema,
  characterVersionSchema,
  createCharacterInputSchema,
  updateCharacterVersionInputSchema,
} from "./characters.ts";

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

const EMPTY_PROFILE = {
  greetingVariants: [],
  quirks: [],
  exampleDialogues: [],
};

const VERSION = {
  id: "00000000-0000-4000-8000-000000000001",
  version: 1,
  core: EMPTY_CORE,
  profile: null,
  attributeWeights: {},
  createdAt: "2026-11-15T00:00:00.000Z",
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

describe("characterProfileSchema", () => {
  it("accepts an empty profile and defaults the arrays", () => {
    expect(characterProfileSchema.parse({})).toEqual(EMPTY_PROFILE);
    expect(characterProfileSchema.safeParse(null).success).toBe(false);
  });

  it("accepts each optional text field at its limit", () => {
    const limits = {
      longDescription: 20_000,
      speechStyle: 4_000,
      relationships: 4_000,
      worldSetting: 6_000,
    } as const;
    for (const [field, limit] of Object.entries(limits)) {
      const input = { ...EMPTY_PROFILE, [field]: "字".repeat(limit) };
      expect(characterProfileSchema.safeParse(input).success).toBe(true);
    }
  });

  it("rejects each optional text field above its limit", () => {
    const limits = {
      longDescription: 20_000,
      speechStyle: 4_000,
      relationships: 4_000,
      worldSetting: 6_000,
    } as const;
    for (const [field, limit] of Object.entries(limits)) {
      const input = { ...EMPTY_PROFILE, [field]: "字".repeat(limit + 1) };
      expect(characterProfileSchema.safeParse(input).success).toBe(false);
    }
  });

  it("caps greeting variants at five and example dialogues at ten", () => {
    expect(
      characterProfileSchema.safeParse({
        greetingVariants: Array.from({ length: 5 }, () => "早上好"),
      }).success,
    ).toBe(true);
    expect(
      characterProfileSchema.safeParse({
        greetingVariants: Array.from({ length: 6 }, () => "早上好"),
      }).success,
    ).toBe(false);
    expect(
      characterProfileSchema.safeParse({
        exampleDialogues: Array.from({ length: 10 }, () => ({ user: "在吗", assistant: "在。" })),
      }).success,
    ).toBe(true);
    expect(
      characterProfileSchema.safeParse({
        exampleDialogues: Array.from({ length: 11 }, () => ({ user: "在吗", assistant: "在。" })),
      }).success,
    ).toBe(false);
  });

  it("limits each greeting variant, quirk and dialogue message", () => {
    expect(
      characterProfileSchema.safeParse({ greetingVariants: ["字".repeat(2_000)] }).success,
    ).toBe(true);
    expect(
      characterProfileSchema.safeParse({ greetingVariants: ["字".repeat(2_001)] }).success,
    ).toBe(false);
    expect(characterProfileSchema.safeParse({ quirks: ["字".repeat(200)] }).success).toBe(true);
    expect(characterProfileSchema.safeParse({ quirks: ["字".repeat(201)] }).success).toBe(false);
    expect(
      characterProfileSchema.safeParse({
        exampleDialogues: [{ user: "字".repeat(2_001), assistant: "" }],
      }).success,
    ).toBe(false);
    expect(
      characterProfileSchema.safeParse({
        exampleDialogues: [{ user: "", assistant: "字".repeat(4_001) }],
      }).success,
    ).toBe(false);
  });

  it("rejects a profile whose content adds up to more than 30000 characters", () => {
    const result = characterProfileSchema.safeParse({
      longDescription: "字".repeat(20_000),
      worldSetting: "字".repeat(6_000),
      greetingVariants: Array.from({ length: 5 }, () => "字".repeat(2_000)),
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain("30000");
  });

  it("accepts a profile whose content reaches exactly 30000 characters", () => {
    expect(
      characterProfileSchema.safeParse({
        longDescription: "字".repeat(20_000),
        speechStyle: "字".repeat(4_000),
        relationships: "字".repeat(4_000),
        worldSetting: "字".repeat(2_000),
      }).success,
    ).toBe(true);
  });

  it("trims text fields and keeps the sticker pack nullable", () => {
    expect(
      characterProfileSchema.parse({
        speechStyle: "  说话慢慢的  ",
        stickerPack: null,
      }),
    ).toEqual({ ...EMPTY_PROFILE, speechStyle: "说话慢慢的", stickerPack: null });
  });
});

describe("characterVersionSchema", () => {
  it("requires a profile that may be null", () => {
    expect(characterVersionSchema.parse(VERSION).profile).toBeNull();
    const withoutProfile: Record<string, unknown> = { ...VERSION };
    delete withoutProfile.profile;
    expect(characterVersionSchema.safeParse(withoutProfile).success).toBe(false);
    expect(
      characterVersionSchema.parse({ ...VERSION, profile: { speechStyle: "句尾带「诶」" } })
        .profile,
    ).toEqual({ ...EMPTY_PROFILE, speechStyle: "句尾带「诶」" });
  });
});

describe("character input schemas", () => {
  it("accepts a create input with a deep profile and without one", () => {
    const base = { name: "小满", core: EMPTY_CORE };
    expect(createCharacterInputSchema.safeParse(base).success).toBe(true);
    expect(createCharacterInputSchema.safeParse({ ...base, profile: null }).success).toBe(true);
    expect(
      createCharacterInputSchema.parse({ ...base, profile: { quirks: ["爱吃甜食"] } }).profile
        ?.quirks,
    ).toEqual(["爱吃甜食"]);
  });

  it("accepts a version update that clears the profile and rejects oversized profiles", () => {
    const base = { core: EMPTY_CORE, attributeWeights: {} };
    expect(updateCharacterVersionInputSchema.safeParse(base).success).toBe(true);
    expect(updateCharacterVersionInputSchema.safeParse({ ...base, profile: null }).success).toBe(
      true,
    );
    expect(
      updateCharacterVersionInputSchema.safeParse({
        ...base,
        profile: { longDescription: "字".repeat(20_001) },
      }).success,
    ).toBe(false);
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
