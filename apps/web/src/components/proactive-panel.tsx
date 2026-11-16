import type {
  ProactiveFrequency,
  ProactivePreferencesDto,
  ProactiveTriggerDto,
  ProactiveTriggerStatus,
} from "@secho/contracts";
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { formatDateTime } from "../lib/time.ts";
import {
  PROACTIVE_FREQUENCY_LABELS,
  PROACTIVE_FREQUENCY_ORDER,
  PROACTIVE_TRIGGER_KIND_LABELS,
  PROACTIVE_TRIGGER_STATUS_LABELS,
  proactiveFormFromPreferences,
  proactivePauseLabel,
  proactivePauseState,
  quietHoursLabel,
  sortProactiveTriggers,
  toUpdateProactivePreferencesInput,
  validateProactivePreferencesForm,
  type ProactivePreferencesFormValues,
} from "../lib/proactive.ts";
import {
  useProactivePreferences,
  useProactiveTriggers,
  useSetProactivePause,
  useUpdateProactivePreferences,
} from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";

const FIELD_CLASS_NAME =
  "rounded-xl bg-canvas/60 px-3 py-2.5 text-[15px] text-ink focus:outline-none focus:ring-2 focus:ring-accent/30";

const LABEL_CLASS_NAME = "text-xs text-muted";

const PAUSE_HOURS = { day: 24, week: 168 } as const;

const TRIGGER_STATUS_CLASS_NAMES: Record<ProactiveTriggerStatus, string> = {
  pending: "text-muted",
  sent: "text-ink/60",
  skipped: "text-muted/60",
  failed: "text-danger",
};

interface ProactivePanelProps {
  characterId: string;
  open: boolean;
  onClose: () => void;
}

export function ProactivePanel({ characterId, open, onClose }: ProactivePanelProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex items-end justify-end">
      <aside
        role="dialog"
        aria-label="主动消息"
        className="pointer-events-auto flex max-h-[88dvh] w-full flex-col overflow-y-auto rounded-t-2xl bg-panel shadow-2xl shadow-black/40 sm:h-full sm:max-h-none sm:w-[420px] sm:rounded-none sm:rounded-l-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-panel/95 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-2 backdrop-blur-sm">
          <p className="text-sm font-medium text-ink">主动消息</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭主动消息"
            className="flex size-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas/60 hover:text-ink"
          >
            ×
          </button>
        </div>
        <ProactivePanelContent characterId={characterId} />
      </aside>
    </div>
  );
}

function ProactivePanelContent({ characterId }: { characterId: string }) {
  const preferences = useProactivePreferences(characterId);
  const triggers = useProactiveTriggers(characterId);

  if (preferences.isPending) {
    return (
      <div className="flex flex-1 items-center justify-center py-20 text-muted">
        <LoadingDots />
      </div>
    );
  }

  if (preferences.error !== null) {
    return (
      <div className="p-4">
        <ErrorBar
          message={preferences.error.message}
          action="重试"
          onAction={() => {
            void preferences.refetch();
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-2">
      <ProactiveSettingsForm characterId={characterId} preferences={preferences.data} />
      <ProactiveTriggerAudit triggers={triggers} />
    </div>
  );
}

function ProactiveSettingsForm({
  characterId,
  preferences,
}: {
  characterId: string;
  preferences: ProactivePreferencesDto;
}) {
  const savePreferences = useUpdateProactivePreferences(characterId);
  const pausePreferences = useSetProactivePause(characterId);
  const [values, setValues] = useState<ProactivePreferencesFormValues>(() =>
    proactiveFormFromPreferences(preferences),
  );
  const [validation, setValidation] = useState<string | null>(null);
  const paused = proactivePauseState(preferences.pausedUntil, Date.now());

  const update = (patch: Partial<ProactivePreferencesFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setValidation(null);
    savePreferences.reset();
  };

  const setPause = (hours: number | null) => {
    pausePreferences.mutate(
      hours === null
        ? { pausedUntil: null }
        : { pausedUntil: new Date(Date.now() + hours * 60 * 60 * 1000).toISOString() },
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const message = validateProactivePreferencesForm(values);
    if (message !== null) {
      setValidation(message);
      return;
    }
    setValidation(null);
    savePreferences.mutate(toUpdateProactivePreferencesInput(values), {
      onSuccess: (saved) => setValues(proactiveFormFromPreferences(saved)),
    });
  };

  return (
    <form
      onSubmit={(event) => {
        submit(event);
      }}
      className="flex flex-col gap-4"
    >
      <div className="flex items-center justify-between gap-3 px-1">
        <span className={LABEL_CLASS_NAME}>开启</span>
        <button
          type="button"
          role="switch"
          aria-checked={values.enabled}
          aria-label="开启主动消息"
          onClick={() => update({ enabled: !values.enabled })}
          className={`flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
            values.enabled ? "bg-accent" : "bg-canvas/70"
          }`}
        >
          <span
            className={`size-5 rounded-full bg-panel transition-transform ${
              values.enabled ? "translate-x-[22px]" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      <label className="flex items-center justify-between gap-3 px-1">
        <span className={LABEL_CLASS_NAME}>频率</span>
        <select
          aria-label="频率"
          value={values.frequency}
          onChange={(event) => update({ frequency: event.target.value as ProactiveFrequency })}
          className={FIELD_CLASS_NAME}
        >
          {PROACTIVE_FREQUENCY_ORDER.map((frequency) => (
            <option key={frequency} value={frequency} className="bg-panel">
              {PROACTIVE_FREQUENCY_LABELS[frequency]}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center justify-between gap-3 px-1">
        <span className={LABEL_CLASS_NAME}>静默</span>
        <div className="flex items-center gap-1.5">
          <input
            type="time"
            aria-label="静默开始"
            value={values.quietStart}
            onChange={(event) => update({ quietStart: event.target.value })}
            className={FIELD_CLASS_NAME}
          />
          <span className="text-muted/70">–</span>
          <input
            type="time"
            aria-label="静默结束"
            value={values.quietEnd}
            onChange={(event) => update({ quietEnd: event.target.value })}
            className={FIELD_CLASS_NAME}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1 px-1">
        <div className="flex items-center justify-between gap-3">
          <span className={LABEL_CLASS_NAME}>时区</span>
          <span className="text-sm text-ink/90">{preferences.timezone}</span>
        </div>
        <p className="text-[11px] text-muted/70">
          静默 {quietHoursLabel(values.quietStart, values.quietEnd)} 按该时区生效
        </p>
      </div>

      <div className="flex flex-col gap-2 px-1">
        <div className="flex items-center justify-between gap-3">
          <span className={LABEL_CLASS_NAME}>暂停</span>
          <span className="text-sm text-ink/90">
            {proactivePauseLabel(preferences.pausedUntil, Date.now())}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPause(PAUSE_HOURS.day)}
            disabled={pausePreferences.isPending}
            className="rounded-full bg-canvas/60 px-3 py-1.5 text-xs text-ink/80 transition-colors hover:bg-canvas disabled:opacity-40"
          >
            24 小时
          </button>
          <button
            type="button"
            onClick={() => setPause(PAUSE_HOURS.week)}
            disabled={pausePreferences.isPending}
            className="rounded-full bg-canvas/60 px-3 py-1.5 text-xs text-ink/80 transition-colors hover:bg-canvas disabled:opacity-40"
          >
            7 天
          </button>
          {paused !== "none" && (
            <button
              type="button"
              onClick={() => setPause(null)}
              disabled={pausePreferences.isPending}
              className="rounded-full px-3 py-1.5 text-xs text-muted transition-colors hover:bg-canvas hover:text-ink disabled:opacity-40"
            >
              取消暂停
            </button>
          )}
        </div>
      </div>

      {validation !== null && (
        <p role="alert" className="px-1 text-sm text-danger">
          {validation}
        </p>
      )}
      {savePreferences.error !== null && (
        <ErrorBar
          message={savePreferences.error.message}
          onClose={() => {
            savePreferences.reset();
          }}
        />
      )}
      {pausePreferences.error !== null && (
        <ErrorBar
          message={pausePreferences.error.message}
          onClose={() => {
            pausePreferences.reset();
          }}
        />
      )}

      <button
        type="submit"
        disabled={savePreferences.isPending}
        className="self-start rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        {savePreferences.isPending ? "保存中" : "保存"}
      </button>
    </form>
  );
}

function ProactiveTriggerAudit({
  triggers,
}: {
  triggers: UseQueryResult<ProactiveTriggerDto[], Error>;
}) {
  if (triggers.isPending) {
    return (
      <div className="flex justify-center py-6 text-muted">
        <LoadingDots />
      </div>
    );
  }

  if (triggers.error !== null) {
    return (
      <section aria-label="最近触发">
        <ErrorBar
          message={triggers.error.message}
          action="重试"
          onAction={() => {
            void triggers.refetch();
          }}
        />
      </section>
    );
  }

  const items = sortProactiveTriggers(triggers.data);

  return (
    <section aria-label="最近触发" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between px-1">
        <p className="text-xs text-muted">最近触发</p>
        {items.length > 0 && (
          <span className="text-[11px] tabular-nums text-muted/60">{items.length} 条</span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="px-1 text-sm text-muted">暂无记录</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map((trigger) => (
            <li
              key={trigger.id}
              className="flex flex-col gap-1 rounded-xl bg-canvas/40 px-2.5 py-2"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="flex items-baseline gap-2">
                  <span className="text-xs text-ink/90">
                    {PROACTIVE_TRIGGER_KIND_LABELS[trigger.kind]}
                  </span>
                  <span className={`text-[11px] ${TRIGGER_STATUS_CLASS_NAMES[trigger.status]}`}>
                    {PROACTIVE_TRIGGER_STATUS_LABELS[trigger.status]}
                  </span>
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted/80">
                  {formatDateTime(trigger.createdAt)}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[11px] text-muted" title={trigger.reason}>
                  {trigger.reason.length > 0 ? trigger.reason : "—"}
                </span>
                <span className="shrink-0 text-[10px] tabular-nums text-muted/40">
                  {trigger.score.toFixed(2)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
