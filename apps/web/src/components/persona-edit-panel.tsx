import type { AttributeWeights, PersonaEditResult } from "@secho/contracts";
import { useState, type FormEvent } from "react";
import { applyPersonaPatches } from "../lib/persona.ts";
import { usePersonaEditSuggest } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";

const INSTRUCTION_MAX_LENGTH = 200;

interface PersonaEditPanelProps {
  characterId: string;
  weights: AttributeWeights;
  onApply: (weights: AttributeWeights) => void;
}

export function PersonaEditPanel({ characterId, weights, onApply }: PersonaEditPanelProps) {
  const suggest = usePersonaEditSuggest(characterId);
  const [instruction, setInstruction] = useState("");
  const [result, setResult] = useState<PersonaEditResult | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = instruction.trim();
    if (trimmed.length === 0 || suggest.isPending) return;
    setResult(null);
    suggest.mutate(trimmed, { onSuccess: setResult });
  };

  const apply = () => {
    if (result === null) return;
    onApply(applyPersonaPatches(weights, result.patches));
    setResult(null);
    setInstruction("");
  };

  return (
    <section aria-label="自然语言调整" className="flex flex-col gap-2">
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          aria-label="调整要求"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          maxLength={INSTRUCTION_MAX_LENGTH}
          placeholder="再傲娇一点，但别那么毒舌"
          disabled={suggest.isPending}
          className="min-w-0 flex-1 rounded-xl bg-panel/70 px-3 py-2 text-sm text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={suggest.isPending || instruction.trim().length === 0}
          className="shrink-0 rounded-full bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
        >
          {suggest.isPending ? "调整中" : "让 AI 调整"}
        </button>
      </form>

      {suggest.error !== null && (
        <ErrorBar message={suggest.error.message} onClose={() => suggest.reset()} />
      )}

      {result !== null && (
        <section aria-label="调整预览" className="rounded-2xl bg-panel/70 p-3">
          <ul className="flex flex-col gap-1.5">
            {result.patches.map((patch) => {
              const delta = patch.afterWeight - patch.beforeWeight;
              return (
                <li
                  key={patch.attributeId}
                  className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm"
                >
                  <span className="shrink-0 text-ink/90">{patch.name}</span>
                  <span className="tabular-nums text-muted">{patch.beforeWeight}</span>
                  <span className="text-muted/50">→</span>
                  <span className={`tabular-nums ${delta > 0 ? "text-accent" : "text-ink/80"}`}>
                    {patch.afterWeight}
                  </span>
                  <span
                    className={`text-xs tabular-nums ${
                      delta > 0 ? "text-accent/80" : "text-muted"
                    }`}
                  >
                    {delta > 0 ? `+${delta}` : delta}
                  </span>
                  {patch.reason.length > 0 && (
                    <span className="text-xs text-muted">{patch.reason}</span>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={apply}
              className="rounded-full bg-accent px-3.5 py-1.5 text-xs font-medium text-canvas transition-opacity hover:opacity-90"
            >
              应用
            </button>
            <button
              type="button"
              onClick={() => setResult(null)}
              className="rounded-full px-3 py-1.5 text-xs text-muted transition-colors hover:bg-canvas/50 hover:text-ink"
            >
              取消
            </button>
          </div>
        </section>
      )}
    </section>
  );
}
