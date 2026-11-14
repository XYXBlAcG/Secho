import type { LoreEntry } from "./entities.ts";

export interface SelectLoreEntriesInput {
  text: string;
  maxChars?: number;
  maxEntries?: number;
}

interface ScoredLoreEntry {
  entry: LoreEntry;
  score: number;
}

function matches(needle: string, haystack: string, caseSensitive: boolean): boolean {
  const target = needle.trim();
  if (target.length === 0) return false;
  if (caseSensitive) return haystack.includes(target);
  return haystack.toLowerCase().includes(target.toLowerCase());
}

export function selectLoreEntries(
  entries: LoreEntry[],
  input: SelectLoreEntriesInput,
): LoreEntry[] {
  const maxChars = input.maxChars ?? 2000;
  const maxEntries = input.maxEntries ?? 8;
  const scored: ScoredLoreEntry[] = [];
  for (const entry of entries) {
    if (!entry.enabled || entry.content.trim().length === 0) continue;
    if (entry.constant) {
      scored.push({ entry, score: 1000 });
      continue;
    }
    const keyMatches = entry.keys.filter((key) =>
      matches(key, input.text, entry.caseSensitive),
    ).length;
    if (keyMatches === 0) continue;
    if (entry.selective && entry.secondaryKeys.length > 0) {
      const secondaryMatches = entry.secondaryKeys.some((key) =>
        matches(key, input.text, entry.caseSensitive),
      );
      if (!secondaryMatches) continue;
    }
    scored.push({ entry, score: keyMatches });
  }
  scored.sort((left, right) =>
    right.score === left.score
      ? right.entry.insertionOrder - left.entry.insertionOrder
      : right.score - left.score,
  );
  const selected: LoreEntry[] = [];
  let usedChars = 0;
  for (const { entry } of scored) {
    if (selected.length >= maxEntries) break;
    if (usedChars + entry.content.length > maxChars) continue;
    selected.push(entry);
    usedChars += entry.content.length;
  }
  return selected.sort((left, right) => left.insertionOrder - right.insertionOrder);
}
