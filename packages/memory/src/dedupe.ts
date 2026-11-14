import { tokenizeForRelevance } from "./scoring.ts";

const WHITESPACE_PATTERN = /\s+/g;
const EDGE_PUNCTUATION_PATTERN = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu;
const DEDUPE_KEY_LIMIT = 500;

export function normalizeMemoryContent(content: string): string {
  return content
    .normalize("NFKC")
    .toLowerCase()
    .replace(WHITESPACE_PATTERN, " ")
    .replace(EDGE_PUNCTUATION_PATTERN, "")
    .trim();
}

export function buildDedupeKey(content: string): string {
  return normalizeMemoryContent(content).slice(0, DEDUPE_KEY_LIMIT);
}

export function jaccardSimilarity(left: string, right: string): number {
  const leftTokens = new Set(tokenizeForRelevance(left));
  const rightTokens = new Set(tokenizeForRelevance(right));
  if (leftTokens.size === 0 && rightTokens.size === 0) return 1;
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection += 1;
  return intersection / (leftTokens.size + rightTokens.size - intersection);
}

export function isLikelyDuplicate(
  existingContent: string,
  candidateContent: string,
  threshold = 0.85,
): boolean {
  if (buildDedupeKey(existingContent) === buildDedupeKey(candidateContent)) return true;
  return jaccardSimilarity(existingContent, candidateContent) >= threshold;
}
