import type { BranchDirection } from "../lib/branches.ts";
import { branchPositionLabel } from "../lib/branches.ts";

interface MessageBranchNavProps {
  index: number;
  total: number;
  align: "start" | "end";
  pending: boolean;
  onSwitch: (direction: BranchDirection) => void;
}

export function MessageBranchNav({
  index,
  total,
  align,
  pending,
  onSwitch,
}: MessageBranchNavProps) {
  return (
    <div
      className={`flex items-center text-[11px] text-muted/60 ${
        align === "end" ? "self-end pr-1" : "self-start pl-1"
      }`}
    >
      <button
        type="button"
        aria-label="上一条分支"
        disabled={pending}
        onClick={() => onSwitch(-1)}
        className="rounded px-1 py-0.5 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-40"
      >
        ‹
      </button>
      <span className="min-w-7 text-center tabular-nums">{branchPositionLabel(index, total)}</span>
      <button
        type="button"
        aria-label="下一条分支"
        disabled={pending}
        onClick={() => onSwitch(1)}
        className="rounded px-1 py-0.5 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-40"
      >
        ›
      </button>
    </div>
  );
}
