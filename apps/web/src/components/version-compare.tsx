import type { AttributeDefinition, CharacterVersionDto } from "@secho/contracts";
import { diffAttributeWeights } from "../lib/persona.ts";

interface VersionCompareProps {
  version: CharacterVersionDto;
  currentVersion: CharacterVersionDto;
  definitions: AttributeDefinition[];
  onClose: () => void;
}

export function VersionCompare({
  version,
  currentVersion,
  definitions,
  onClose,
}: VersionCompareProps) {
  const diffs = diffAttributeWeights(
    version.attributeWeights,
    currentVersion.attributeWeights,
    definitions,
  );

  return (
    <section aria-label="版本对比" className="mt-3 rounded-2xl bg-panel/70 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">
          v{version.version}
          <span className="mx-1.5 text-muted/50">→</span>v{currentVersion.version}（当前）
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭对比"
          className="flex size-7 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas/60 hover:text-ink"
        >
          ×
        </button>
      </div>
      {diffs.length === 0 ? (
        <p className="pt-2 text-sm text-muted">两个版本属性一致</p>
      ) : (
        <ul className="flex flex-col gap-1.5 pt-2">
          {diffs.map((diff) => (
            <li key={diff.attributeId} className="flex items-baseline gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-ink/90">{diff.name}</span>
              <span className="tabular-nums text-muted">{diff.beforeWeight}</span>
              <span className="text-muted/50">→</span>
              <span className={`tabular-nums ${diff.delta > 0 ? "text-accent" : "text-ink/80"}`}>
                {diff.afterWeight}
              </span>
              <span
                className={`w-9 text-right text-xs tabular-nums ${
                  diff.delta > 0 ? "text-accent/80" : "text-muted"
                }`}
              >
                {diff.delta > 0 ? `+${diff.delta}` : diff.delta}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
