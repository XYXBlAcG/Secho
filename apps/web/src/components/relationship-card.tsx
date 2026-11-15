import type { RelationshipDto, RelationshipIntent } from "@secho/contracts";
import {
  RELATIONSHIP_INTENT_LABELS,
  RELATIONSHIP_INTENT_ORDER,
  RELATIONSHIP_STAGE_LABELS,
  metricPercent,
  relationshipMetrics,
} from "../lib/relationship.ts";
import { formatDateTime } from "../lib/time.ts";

interface RelationshipCardProps {
  relationship: RelationshipDto;
  updating: boolean;
  onSelectIntent: (intent: RelationshipIntent) => void;
}

export function RelationshipCard({
  relationship,
  updating,
  onSelectIntent,
}: RelationshipCardProps) {
  const metrics = relationshipMetrics(relationship);

  return (
    <section aria-label="关系" className="rounded-2xl bg-panel/70 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-lg font-medium text-ink">
          {RELATIONSHIP_STAGE_LABELS[relationship.stage]}
        </p>
        <p className="text-[11px] text-muted">
          {relationship.lastInteractionAt === null
            ? "还没有互动"
            : `${relationship.interactionCount} 次互动 · 最后 ${formatDateTime(relationship.lastInteractionAt)}`}
        </p>
      </div>

      <div role="group" aria-label="关系意图" className="mt-3 flex flex-wrap gap-1">
        {RELATIONSHIP_INTENT_ORDER.map((intent) => {
          const active = relationship.intent === intent;
          return (
            <button
              key={intent}
              type="button"
              onClick={() => onSelectIntent(intent)}
              disabled={updating}
              aria-pressed={active}
              className={`rounded-full px-3 py-1 text-xs transition-colors disabled:opacity-40 ${
                active ? "bg-accent/15 text-accent" : "text-muted hover:bg-canvas/60 hover:text-ink"
              }`}
            >
              {RELATIONSHIP_INTENT_LABELS[intent]}
            </button>
          );
        })}
      </div>

      <dl className="mt-4 flex flex-col gap-2">
        {metrics.map((metric) => {
          const percent = metricPercent(metric.value);
          return (
            <div key={metric.key} className="flex items-center gap-2.5">
              <dt className="w-8 shrink-0 text-xs text-muted">{metric.label}</dt>
              <dd className="flex min-w-0 flex-1 items-center gap-2.5">
                <div
                  role="progressbar"
                  aria-label={metric.label}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-canvas"
                >
                  <div
                    className={`h-full rounded-full ${
                      metric.key === "tension" ? "bg-danger/50" : "bg-accent/60"
                    }`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
                <span className="w-7 shrink-0 text-right text-[11px] tabular-nums text-muted">
                  {percent}
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
