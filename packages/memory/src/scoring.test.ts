import { describe, expect, it } from "vitest";
import {
  SCORE_WEIGHTS,
  cosineSimilarity,
  keywordRelevance,
  mmrSelect,
  normalizeImportance,
  recencyScore,
  scoreMemory,
  tokenizeForRelevance,
} from "./scoring.ts";

const NOW = new Date("2026-02-15T00:00:00.000Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
}

describe("SCORE_WEIGHTS", () => {
  it("matches the planned formula weights", () => {
    expect(SCORE_WEIGHTS).toEqual({
      relevance: 0.45,
      importance: 0.25,
      recency: 0.2,
      relationshipFit: 0.1,
    });
  });
});

describe("normalizeImportance", () => {
  it("maps importance 1-10 onto 0-1", () => {
    expect(normalizeImportance(1)).toBe(0);
    expect(normalizeImportance(10)).toBe(1);
    expect(normalizeImportance(5.5)).toBe(0.5);
  });

  it("clamps out-of-range importance", () => {
    expect(normalizeImportance(0)).toBe(0);
    expect(normalizeImportance(11)).toBe(1);
  });
});

describe("recencyScore", () => {
  it("decays by half every half-life", () => {
    expect(recencyScore(NOW, daysAgo(0))).toBe(1);
    expect(recencyScore(NOW, daysAgo(30))).toBeCloseTo(0.5);
    expect(recencyScore(NOW, daysAgo(60))).toBeCloseTo(0.25);
    expect(recencyScore(NOW, daysAgo(90))).toBeCloseTo(0.125);
  });

  it("honors a custom half-life", () => {
    expect(recencyScore(NOW, daysAgo(1), 1)).toBeCloseTo(0.5);
    expect(recencyScore(NOW, daysAgo(2), 1)).toBeCloseTo(0.25);
  });

  it("clamps future timestamps to 1", () => {
    expect(recencyScore(NOW, new Date("2026-03-01T00:00:00.000Z"))).toBe(1);
  });
});

describe("tokenizeForRelevance", () => {
  it("splits Chinese into bigrams", () => {
    expect(tokenizeForRelevance("我喜欢")).toEqual(["我喜", "喜欢"]);
  });

  it("keeps English words and digits while dropping stopwords and single characters", () => {
    expect(tokenizeForRelevance("Hello, the WORLD 2025 a")).toEqual(["hello", "world", "2025"]);
  });

  it("handles mixed Chinese and English text", () => {
    expect(tokenizeForRelevance("喜欢 the cat")).toEqual(["喜欢", "cat"]);
  });

  it("returns no tokens for empty or punctuation-only text", () => {
    expect(tokenizeForRelevance("")).toEqual([]);
    expect(tokenizeForRelevance("，。！")).toEqual([]);
  });
});

describe("keywordRelevance", () => {
  it("is 1 when every query token appears in content", () => {
    expect(keywordRelevance("用户喜欢喝咖啡", "用户喜欢喝咖啡")).toBe(1);
    expect(keywordRelevance("用户喜欢喝咖啡", "咖啡")).toBe(1);
  });

  it("is the hit ratio when only some query tokens appear", () => {
    expect(keywordRelevance("用户喜欢喝咖啡", "咖啡 蛋糕")).toBe(0.5);
  });

  it("is 0 for empty queries or no overlap", () => {
    expect(keywordRelevance("用户喜欢喝咖啡", "")).toBe(0);
    expect(keywordRelevance("用户喜欢喝咖啡", "北京")).toBe(0);
  });
});

describe("cosineSimilarity", () => {
  it("computes cosine for equal-length vectors", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  });

  it("returns 0 for mismatched lengths or zero vectors", () => {
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    expect(cosineSimilarity([0, 0], [0, 0])).toBe(0);
    expect(cosineSimilarity([], [])).toBe(0);
  });
});

describe("scoreMemory", () => {
  it("combines the four weighted components", () => {
    const result = scoreMemory({
      content: "用户喜欢喝咖啡",
      importance: 1,
      updatedAt: daysAgo(30),
      now: NOW,
      query: "咖啡",
    });

    expect(result.relevance).toBe(1);
    expect(result.score).toBeCloseTo(0.45 + 0 + 0.1 + 0.05);
  });

  it("prefers embedding cosine over keyword relevance when both vectors exist", () => {
    const result = scoreMemory({
      content: "完全无关的文本",
      importance: 10,
      updatedAt: NOW,
      now: NOW,
      query: "咖啡",
      queryEmbedding: [1, 0, 0],
      memoryEmbedding: [1, 0, 0],
    });

    expect(result.relevance).toBe(1);
    expect(result.score).toBeCloseTo(0.45 + 0.25 + 0.2 + 0.05);
  });

  it("falls back to keyword relevance when embeddings are missing or mismatched", () => {
    const missing = scoreMemory({
      content: "用户喜欢喝咖啡",
      importance: 5,
      updatedAt: NOW,
      now: NOW,
      query: "咖啡",
      queryEmbedding: [1, 0],
      memoryEmbedding: null,
    });
    expect(missing.relevance).toBe(1);

    const mismatched = scoreMemory({
      content: "用户喜欢喝咖啡",
      importance: 5,
      updatedAt: NOW,
      now: NOW,
      query: "咖啡",
      queryEmbedding: [1, 0],
      memoryEmbedding: [1, 0, 0],
    });
    expect(mismatched.relevance).toBe(1);
  });

  it("honors relationshipFit input", () => {
    const result = scoreMemory({
      content: "用户喜欢喝咖啡",
      importance: 10,
      updatedAt: NOW,
      now: NOW,
      query: "咖啡",
      relationshipFit: 1,
    });

    expect(result.score).toBeCloseTo(1);
  });
});

describe("mmrSelect", () => {
  it("suppresses a near-duplicate high-score candidate in favor of diversity", () => {
    const candidates = [
      { memory: { id: "a" }, score: 1, content: "用户喜欢喝咖啡" },
      { memory: { id: "b" }, score: 0.95, content: "用户喜欢喝咖啡。" },
      { memory: { id: "c" }, score: 0.8, content: "用户在北京工作" },
    ];

    const selected = mmrSelect(candidates, 2);

    expect(selected.map((candidate) => candidate.memory.id)).toEqual(["a", "c"]);
    expect(candidates.map((candidate) => candidate.memory.id)).toEqual(["a", "b", "c"]);
  });

  it("uses embedding cosine similarity when embeddings exist", () => {
    const candidates = [
      { memory: { id: "a" }, score: 1, content: "alpha", embedding: [1, 0] },
      { memory: { id: "b" }, score: 0.9, content: "beta", embedding: [1, 0] },
      { memory: { id: "c" }, score: 0.85, content: "gamma", embedding: [0, 1] },
    ];

    const selected = mmrSelect(candidates, 2);

    expect(selected.map((candidate) => candidate.memory.id)).toEqual(["a", "c"]);
  });

  it("returns at most maxCount candidates and handles zero", () => {
    const candidates = [
      { memory: { id: "a" }, score: 1, content: "用户喜欢喝咖啡" },
      { memory: { id: "b" }, score: 0.9, content: "用户在北京工作" },
    ];

    expect(mmrSelect(candidates, 0)).toEqual([]);
    expect(mmrSelect(candidates, 5)).toHaveLength(2);
  });
});
