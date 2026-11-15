import type { MemorySensitivity } from "@secho/contracts";
import type { Memory, MemoryDerivation, MemoryDerivationKind } from "@secho/core";

const SENSITIVITY_RANK: Record<MemorySensitivity, number> = {
  normal: 0,
  sensitive: 1,
  secret: 2,
};

export function deriveSensitivity(
  sources: ReadonlyArray<Pick<Memory, "sensitivity">>,
): MemorySensitivity {
  let highest: MemorySensitivity = "normal";
  for (const source of sources)
    if (SENSITIVITY_RANK[source.sensitivity] > SENSITIVITY_RANK[highest])
      highest = source.sensitivity;
  return highest;
}

export function buildMemoryDerivations(
  derivedMemoryId: string,
  sources: ReadonlyArray<Pick<Memory, "id">>,
  kind: MemoryDerivationKind,
  createdAt: Date,
): MemoryDerivation[] {
  return [...new Set(sources.map((source) => source.id))].map((sourceMemoryId) => ({
    derivedMemoryId,
    sourceMemoryId,
    kind,
    createdAt,
  }));
}
