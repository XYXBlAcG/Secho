import { describe, expect, it } from "vitest";
import { buildMemoryDedupeKey, normalizeMemoryContent } from "@secho/core";
import { isLikelyDuplicate, jaccardSimilarity } from "./dedupe.ts";

describe("normalizeMemoryContent", () => {
  it("trims, collapses whitespace, lowercases English and strips edge punctuation", () => {
    expect(normalizeMemoryContent("  Hello   World！ ")).toBe("hello world");
  });

  it("unifies full-width characters via NFKC", () => {
    expect(normalizeMemoryContent("ＡＢＣ　１２３")).toBe("abc 123");
    expect(normalizeMemoryContent("，你好，世界。")).toBe("你好,世界");
  });

  it("keeps Chinese content unchanged", () => {
    expect(normalizeMemoryContent("用户喜欢喝咖啡")).toBe("用户喜欢喝咖啡");
  });
});

describe("buildMemoryDedupeKey", () => {
  it("is stable for equivalent content", () => {
    expect(buildMemoryDedupeKey("用户喜欢喝咖啡。")).toBe(buildMemoryDedupeKey(" 用户喜欢喝咖啡 "));
  });

  it("truncates normalized content to 500 characters", () => {
    expect(buildMemoryDedupeKey("啊".repeat(600))).toHaveLength(500);
  });
});

describe("jaccardSimilarity", () => {
  it("is 1 for identical content and 0 for disjoint content", () => {
    expect(jaccardSimilarity("用户喜欢猫", "用户喜欢猫")).toBe(1);
    expect(jaccardSimilarity("用户喜欢猫", "今天天气不错")).toBe(0);
  });

  it("measures partial overlap", () => {
    expect(jaccardSimilarity("用户喜欢猫", "用户喜欢狗")).toBeCloseTo(0.6);
  });
});

describe("isLikelyDuplicate", () => {
  it("detects exact duplicates regardless of edge punctuation and whitespace", () => {
    expect(isLikelyDuplicate("用户喜欢喝美式咖啡", "用户喜欢喝美式咖啡。")).toBe(true);
  });

  it("detects near duplicates above the threshold", () => {
    expect(isLikelyDuplicate("用户喜欢喝冰美式咖啡", "用户喜欢喝冰美式咖啡啊")).toBe(true);
  });

  it("rejects unrelated content", () => {
    expect(isLikelyDuplicate("用户喜欢喝咖啡", "用户在北京工作")).toBe(false);
  });

  it("honors a custom threshold", () => {
    expect(isLikelyDuplicate("用户喜欢猫", "用户喜欢狗", 0.5)).toBe(true);
    expect(isLikelyDuplicate("用户喜欢猫", "用户喜欢狗")).toBe(false);
  });
});
