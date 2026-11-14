import type { PersonaAdaptationDto } from "@secho/contracts";
import {
  DELTA_TONE_CLASS,
  deltaTone,
  formatDelta,
  sortAdaptations,
  visibleAdaptations,
} from "../lib/relationship.ts";

interface PersonaAdaptationsProps {
  adaptations: PersonaAdaptationDto[];
}

export function PersonaAdaptations({ adaptations }: PersonaAdaptationsProps) {
  const items = sortAdaptations(visibleAdaptations(adaptations));
  const changed = adaptations.some((adaptation) => adaptation.offset !== 0);

  return (
    <section aria-label="当前与原始">
      <h2 className="px-3 text-xs text-muted">当前与原始</h2>
      {!changed ? (
        <p className="px-3 py-5 text-sm text-muted">目前与基础人格一致</p>
      ) : (
        <ul className="mt-1 flex flex-col">
          {items.map((item) => (
            <li key={item.attributeId} className="flex items-baseline gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{item.attributeName}</span>
              {item.locked && (
                <span className="shrink-0 rounded-full bg-accent/15 px-1.5 text-[10px] text-accent">
                  锁
                </span>
              )}
              <span className="shrink-0 text-[11px] tabular-nums text-muted">
                {item.baseWeight} → {item.effectiveWeight}
              </span>
              <span
                className={`w-8 shrink-0 text-right text-xs tabular-nums ${
                  DELTA_TONE_CLASS[deltaTone(item.offset)]
                }`}
              >
                {formatDelta(item.offset)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
