import type { AttributeDefinition, AttributeWeights } from "@secho/contracts";

export interface SuggestAttributeWeightsInput {
  text: string;
  tags: string[];
  definitions: AttributeDefinition[];
  maxSuggestions?: number;
}

function aliasVariants(definition: AttributeDefinition): string[] {
  return [definition.names.en, definition.names.ja]
    .filter((name): name is string => typeof name === "string" && name.length >= 4)
    .map((name) => name.toLowerCase());
}

export function suggestAttributeWeights(input: SuggestAttributeWeightsInput): AttributeWeights {
  const maxSuggestions = input.maxSuggestions ?? 12;
  const tags = input.tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag.length > 0);
  const haystack = `${input.tags.join(" ")}\n${input.text}`.toLowerCase();
  const scored: Array<{ attributeId: string; score: number }> = [];
  for (const definition of input.definitions) {
    const zh = definition.names.zh.toLowerCase();
    const aliases = aliasVariants(definition);
    let score = 0;
    if ([zh, ...aliases].some((variant) => tags.includes(variant))) score = 85;
    else if (haystack.includes(zh)) score = 60;
    else if (aliases.some((variant) => haystack.includes(variant))) score = 45;
    if (score > 0) scored.push({ attributeId: definition.id, score });
  }
  scored.sort((left, right) =>
    right.score === left.score
      ? left.attributeId < right.attributeId
        ? -1
        : 1
      : right.score - left.score,
  );
  const weights: AttributeWeights = {};
  for (const entry of scored.slice(0, maxSuggestions))
    weights[entry.attributeId] = { weight: entry.score, locked: false };
  return weights;
}
