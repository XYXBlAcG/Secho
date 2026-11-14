export type BranchDirection = -1 | 1;

interface BranchWindow {
  index: number;
  total: number;
}

interface BranchTarget extends BranchWindow {
  branches: ReadonlyArray<{ id: string }>;
}

export function branchPositionLabel(index: number, total: number): string {
  return `${index + 1}/${total}`;
}

export function adjacentBranchIndex(
  index: number,
  total: number,
  direction: BranchDirection,
): number | null {
  if (total < 2 || index < 0 || index >= total) return null;
  return (index + direction + total) % total;
}

export function adjacentBranchId(
  { index, total, branches }: BranchTarget,
  direction: BranchDirection,
): string | null {
  const target = adjacentBranchIndex(index, total, direction);
  if (target === null) return null;
  return branches[target]?.id ?? null;
}
