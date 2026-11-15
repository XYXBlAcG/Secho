import { buildMemoryDedupeKey } from "@secho/core";
import { tokenizeForRelevance } from "./scoring.ts";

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
  if (buildMemoryDedupeKey(existingContent) === buildMemoryDedupeKey(candidateContent)) return true;
  return jaccardSimilarity(existingContent, candidateContent) >= threshold;
}
