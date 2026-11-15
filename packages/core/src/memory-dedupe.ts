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

export function buildMemoryDedupeKey(content: string): string {
  return normalizeMemoryContent(content).slice(0, DEDUPE_KEY_LIMIT);
}
