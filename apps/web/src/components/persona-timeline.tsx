import type { TraitTimelineEntryDto } from "@secho/contracts";
import { useState } from "react";
import {
  DELTA_TONE_CLASS,
  PERSONA_APPROVED_BY_LABELS,
  deltaTone,
  formatDelta,
  sortTimeline,
} from "../lib/relationship.ts";
import { formatDateTime } from "../lib/time.ts";

interface PersonaTimelineProps {
  entries: TraitTimelineEntryDto[];
  rollingBackId: string | null;
  resetting: boolean;
  onRollback: (updateId: string) => void;
  onReset: () => void;
}

export function PersonaTimeline({
  entries,
  rollingBackId,
  resetting,
  onRollback,
  onReset,
}: PersonaTimelineProps) {
  const [confirmingReset, setConfirmingReset] = useState(false);
  const timeline = sortTimeline(entries);
  const busy = rollingBackId !== null || resetting;

  return (
    <section aria-label="人格时间线">
      <div className="flex items-center justify-between gap-2 px-3">
        <h2 className="text-xs text-muted">人格时间线</h2>
        {confirmingReset ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setConfirmingReset(false);
                onReset();
              }}
              disabled={busy}
              className="rounded-full bg-danger/10 px-2.5 py-1 text-[11px] text-danger transition-colors hover:bg-danger/20 disabled:opacity-40"
            >
              {resetting ? "回滚中" : "确认回到基础人格"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingReset(false)}
              className="rounded-full px-2 py-1 text-[11px] text-muted transition-colors hover:text-ink"
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingReset(true)}
            className="rounded-full px-2.5 py-1 text-[11px] text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            回到基础人格
          </button>
        )}
      </div>

      {timeline.length === 0 ? (
        <p className="px-3 py-6 text-sm text-muted">还没有人格变化，随着相处会出现</p>
      ) : (
        <ul className="mt-1 flex flex-col">
          {timeline.map((entry) => (
            <li key={entry.id} className="px-3 py-2.5">
              <div className="flex items-baseline gap-2">
                <p className="min-w-0 flex-1 truncate text-sm text-ink">{entry.attributeName}</p>
                <span className="shrink-0 text-[11px] tabular-nums text-muted">
                  {entry.beforeWeight} → {entry.afterWeight}
                </span>
                <span
                  className={`w-8 shrink-0 text-right text-xs tabular-nums ${
                    DELTA_TONE_CLASS[deltaTone(entry.delta)]
                  }`}
                >
                  {formatDelta(entry.delta)}
                </span>
                <button
                  type="button"
                  onClick={() => onRollback(entry.id)}
                  disabled={busy}
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
                >
                  {rollingBackId === entry.id ? "回滚中" : "回滚"}
                </button>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted">
                {entry.reason} · {PERSONA_APPROVED_BY_LABELS[entry.approvedBy]} ·{" "}
                {formatDateTime(entry.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
