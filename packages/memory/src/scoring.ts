export const SCORE_WEIGHTS = {
  relevance: 0.45,
  importance: 0.25,
  recency: 0.2,
  relationshipFit: 0.1,
} as const;

const HALF_LIFE_DAYS = 30;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const TOKEN_PATTERN = /[\u4e00-\u9fff]+|[a-z0-9]+/g;
const CHINESE_PATTERN = /[\u4e00-\u9fff]/;

const ENGLISH_STOPWORDS = new Set([
  "a",
  "about",
  "after",
  "again",
  "all",
  "also",
  "am",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "before",
  "being",
  "both",
  "but",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "down",
  "each",
  "few",
  "for",
  "from",
  "had",
  "has",
  "have",
  "he",
  "her",
  "here",
  "him",
  "his",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "many",
  "may",
  "me",
  "might",
  "more",
  "most",
  "much",
  "must",
  "my",
  "no",
  "nor",
  "not",
  "of",
  "off",
  "on",
  "once",
  "only",
  "or",
  "other",
  "our",
  "out",
  "over",
  "own",
  "same",
  "she",
  "should",
  "so",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "to",
  "too",
  "up",
  "us",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
  "yes",
  "you",
  "your",
]);

const CHINESE_STOP_BIGRAMS = new Set([
  "我们",
  "你们",
  "他们",
  "她们",
  "什么",
  "这个",
  "那个",
  "这些",
  "那些",
  "就是",
  "然后",
  "但是",
  "因为",
  "所以",
  "可以",
  "一个",
  "自己",
  "觉得",
  "时候",
  "知道",
  "现在",
  "还是",
  "已经",
  "如果",
  "只是",
  "真的",
  "怎么",
  "一下",
  "这样",
  "那样",
  "其实",
  "而且",
  "或者",
  "还有",
  "比较",
  "非常",
  "有点",
  "有些",
  "应该",
  "需要",
  "可能",
  "不会",
  "对不起",
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeImportance(importance: number): number {
  return clamp((clamp(importance, 1, 10) - 1) / 9, 0, 1);
}

export function recencyScore(now: Date, occurredAt: Date, halfLifeDays = HALF_LIFE_DAYS): number {
  const ageDays = (now.getTime() - occurredAt.getTime()) / MILLISECONDS_PER_DAY;
  return clamp(Math.pow(0.5, Math.max(0, ageDays) / halfLifeDays), 0, 1);
}

export function tokenizeForRelevance(text: string): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  const push = (token: string): void => {
    if (seen.has(token)) return;
    seen.add(token);
    tokens.push(token);
  };
  const matches = text.toLowerCase().match(TOKEN_PATTERN) ?? [];
  for (const match of matches) {
    if (CHINESE_PATTERN.test(match)) {
      if (match.length < 2) continue;
      for (let index = 0; index + 1 < match.length; index += 1) {
        const bigram = match.slice(index, index + 2);
        if (!CHINESE_STOP_BIGRAMS.has(bigram)) push(bigram);
      }
      continue;
    }
    if (match.length < 2 || ENGLISH_STOPWORDS.has(match)) continue;
    push(match);
  }
  return tokens;
}

export function keywordRelevance(content: string, query: string): number {
  const queryTokens = tokenizeForRelevance(query);
  if (queryTokens.length === 0) return 0;
  const contentTokens = new Set(tokenizeForRelevance(content));
  let hits = 0;
  for (const token of queryTokens) if (contentTokens.has(token)) hits += 1;
  return hits / queryTokens.length;
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length === 0 || left.length !== right.length) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;
    dot += leftValue * rightValue;
    leftNorm += leftValue * leftValue;
    rightNorm += rightValue * rightValue;
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export interface MemoryScoreInput {
  content: string;
  importance: number;
  updatedAt: Date;
  now: Date;
  query: string;
  queryEmbedding?: number[] | null;
  memoryEmbedding?: number[] | null;
  relationshipFit?: number;
}

export interface MemoryScore {
  score: number;
  relevance: number;
}

export function scoreMemory(input: MemoryScoreInput): MemoryScore {
  const queryEmbedding = input.queryEmbedding ?? null;
  const memoryEmbedding = input.memoryEmbedding ?? null;
  const embeddingRelevance =
    queryEmbedding !== null &&
    memoryEmbedding !== null &&
    queryEmbedding.length === memoryEmbedding.length
      ? clamp(cosineSimilarity(queryEmbedding, memoryEmbedding), 0, 1)
      : null;
  const relevance = embeddingRelevance ?? keywordRelevance(input.content, input.query);
  const score =
    SCORE_WEIGHTS.relevance * relevance +
    SCORE_WEIGHTS.importance * normalizeImportance(input.importance) +
    SCORE_WEIGHTS.recency * recencyScore(input.now, input.updatedAt) +
    SCORE_WEIGHTS.relationshipFit * clamp(input.relationshipFit ?? 0.5, 0, 1);
  return { score, relevance };
}

export interface MmrCandidate {
  memory: unknown;
  score: number;
  embedding?: number[] | null;
  content: string;
}

function candidateSimilarity(left: MmrCandidate, right: MmrCandidate): number {
  const leftEmbedding = left.embedding ?? null;
  const rightEmbedding = right.embedding ?? null;
  if (leftEmbedding !== null && rightEmbedding !== null) {
    if (leftEmbedding.length === 0 || leftEmbedding.length !== rightEmbedding.length) return 0;
    return clamp(cosineSimilarity(leftEmbedding, rightEmbedding), 0, 1);
  }
  if (leftEmbedding === null && rightEmbedding === null)
    return keywordRelevance(left.content, right.content);
  return 0;
}

export function mmrSelect<T extends MmrCandidate>(
  candidates: T[],
  maxCount: number,
  lambda = 0.7,
): T[] {
  const pool = [...candidates];
  const selected: T[] = [];
  const target = Math.max(0, Math.floor(maxCount));
  while (selected.length < target && pool.length > 0) {
    let bestIndex = 0;
    let bestValue = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < pool.length; index += 1) {
      const candidate = pool[index];
      if (!candidate) continue;
      let maxSimilarity = 0;
      for (const chosen of selected)
        maxSimilarity = Math.max(maxSimilarity, candidateSimilarity(candidate, chosen));
      const value = candidate.score - lambda * maxSimilarity;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = index;
      }
    }
    const [chosen] = pool.splice(bestIndex, 1);
    if (!chosen) break;
    selected.push(chosen);
  }
  return selected;
}
