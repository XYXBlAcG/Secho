import type { EvalPreference, EvalRatingTag, EvalScore } from "@secho/contracts";
import { evalRatingTagSchema } from "@secho/contracts";
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { isUnauthorizedError } from "../lib/api-error.ts";
import {
  useEvalNext,
  useEvalRun,
  useEvalRuns,
  useEvalSummary,
  useRevokeEvalRating,
  useSubmitEvalRating,
} from "../lib/queries.ts";

const PREFERENCE_LABELS: Record<EvalPreference, string> = {
  left: "A 更像",
  right: "B 更像",
  both: "都可以",
  neither: "都不对",
  skip: "跳过",
};

const SCORE_LABELS: Record<keyof EvalScore, string> = {
  naturalness: "自然度",
  voice: "人物语气",
  contextFit: "情境适合",
  grounding: "连贯与依据",
};

const SCORE_KEYS = Object.keys(SCORE_LABELS) as Array<keyof EvalScore>;

export function EvalRoute() {
  const { runId } = useParams<{ runId: string }>();
  return <EvalPage runId={runId ?? null} />;
}

function EvalPage({ runId }: { runId: string | null }) {
  return (
    <main className="min-h-dvh pb-16">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.6rem)] pb-2.5">
          <Link
            to={runId === null ? "/" : "/eval"}
            aria-label="返回"
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            ←
          </Link>
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
            {runId === null ? "交互评测" : "盲评"}
          </p>
          <ThemeToggle />
        </div>
      </header>
      <section className="mx-auto w-full max-w-3xl px-3">
        {runId === null ? <RunList /> : <RatingFlow runId={runId} />}
      </section>
    </main>
  );
}

function RunList() {
  const runs = useEvalRuns();
  if (isUnauthorizedError(runs.error)) return <Navigate to="/login" replace />;
  if (runs.isPending)
    return (
      <div className="flex justify-center py-16 text-muted">
        <LoadingDots />
      </div>
    );
  if (runs.error !== null)
    return (
      <div className="pt-4">
        <ErrorBar
          message={runs.error.message}
          action="重试"
          onAction={() => {
            void runs.refetch();
          }}
        />
      </div>
    );
  const items = runs.data ?? [];
  if (items.length === 0)
    return (
      <div className="flex flex-col gap-2 pt-6 text-sm text-muted">
        <p>还没有评测运行。</p>
        <p>
          先在终端运行 <code className="rounded bg-panel px-1.5 py-0.5">pnpm eval:import</code>
          导入旧样本，再回来逐条盲评。
        </p>
      </div>
    );
  return (
    <ul className="flex flex-col gap-2 pt-4">
      {items.map((run) => (
        <li key={run.id}>
          <Link
            to={`/eval/${run.id}`}
            className="flex flex-col gap-1 rounded-2xl bg-panel/70 px-4 py-3 transition-colors hover:bg-panel"
          >
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{run.title}</span>
              <span className="shrink-0 text-[11px] text-muted">
                {run.source === "imported" ? "导入" : "生成"} · {run.caseCount} 题
              </span>
            </span>
            <span className="text-xs text-muted">
              创建于 {new Date(run.createdAt).toLocaleDateString("zh-CN")}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function RatingFlow({ runId }: { runId: string }) {
  const next = useEvalNext(runId);
  const run = useEvalRun(runId);
  const submit = useSubmitEvalRating(runId);
  const revoke = useRevokeEvalRating(runId);
  const [preference, setPreference] = useState<EvalPreference | null>(null);
  const [tags, setTags] = useState<EvalRatingTag[]>([]);
  const [rewrite, setRewrite] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [scores, setScores] = useState<EvalScore>({});
  const caseId = next.data?.case.caseId ?? null;
  const lastActiveRating = (run.data?.ratings ?? [])
    .filter((rating) => rating.revokedAt === null)
    .at(-1);

  useEffect(() => {
    setPreference(null);
    setTags([]);
    setRewrite("");
    setDetailsOpen(false);
    setScores({});
  }, [caseId]);

  if (
    isUnauthorizedError(next.error) ||
    isUnauthorizedError(run.error) ||
    isUnauthorizedError(submit.error)
  )
    return <Navigate to="/login" replace />;

  if (next.isPending)
    return (
      <div className="flex justify-center py-16 text-muted">
        <LoadingDots />
      </div>
    );
  if (next.error !== null)
    return (
      <div className="pt-4">
        <ErrorBar
          message={next.error.message}
          action="重试"
          onAction={() => {
            void next.refetch();
          }}
        />
      </div>
    );
  if (next.data === null) return <Finished runId={runId} />;

  const current = next.data;
  const progress = current.progress;
  const reveal = submit.data ?? null;
  const submitRating = () => {
    if (preference === null) return;
    submit.mutate(
      {
        caseId: current.case.caseId,
        input: {
          preference,
          tags,
          annotations: [],
          ...(rewrite.trim().length > 0 ? { rewrite: rewrite.trim() } : {}),
          ...(Object.keys(scores).length > 0 ? { scores } : {}),
        },
      },
      {},
    );
  };

  if (reveal !== null)
    return (
      <div className="flex flex-col gap-4 pt-2">
        <div className="flex items-center justify-between text-xs text-muted">
          <span>{current.run.title}</span>
          <span className="tabular-nums">
            {progress.rated + 1} / {progress.total}
          </span>
        </div>
        <section className="flex flex-col gap-2 rounded-2xl bg-panel/60 p-3 text-xs">
          <p className="text-ink">已记录：{PREFERENCE_LABELS[reveal.rating.preference]}</p>
          {reveal.reveal.map((sample, index) => (
            <div
              key={sample.sampleId}
              className="flex flex-col gap-1 rounded-xl bg-canvas/60 p-2.5"
            >
              <p className="text-muted">
                {index === 0 ? "左" : "右"} · {sample.variantLabel}
              </p>
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink/90">
                {sample.deliveredText}
              </p>
              {sample.internalPolicy !== null && (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] text-muted">
                  {JSON.stringify(sample.internalPolicy, null, 2)}
                </pre>
              )}
            </div>
          ))}
        </section>
        {submit.error !== null && <ErrorBar message={submit.error.message} />}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              submit.reset();
              void next.refetch();
            }}
            className="rounded-full bg-accent/15 px-4 py-1.5 text-sm text-accent transition-colors hover:bg-accent/20"
          >
            下一题
          </button>
          <button
            type="button"
            onClick={() =>
              revoke.mutate(reveal.rating.id, {
                onSuccess: () => {
                  submit.reset();
                  void next.refetch();
                },
              })
            }
            disabled={revoke.isPending}
            className="text-xs text-muted transition-colors hover:text-danger disabled:opacity-40"
          >
            撤销这题
          </button>
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-4 pt-2">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>{current.run.title}</span>
        <span className="tabular-nums">
          {progress.rated} / {progress.total}
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-canvas/70">
        <div
          className="h-full rounded-full bg-accent/70"
          style={{
            width: `${progress.total === 0 ? 0 : (progress.rated / progress.total) * 100}%`,
          }}
        />
      </div>

      <section className="flex flex-col gap-2 rounded-2xl bg-panel/60 p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
          <span className="rounded-full bg-canvas/70 px-2 py-0.5 text-ink/80">
            {current.case.characterName}
          </span>
          {current.case.counterpartName !== null && (
            <span className="rounded-full bg-canvas/70 px-2 py-0.5">
              对话对象 {current.case.counterpartName}
            </span>
          )}
          {current.case.mode !== null && (
            <span className="rounded-full bg-canvas/70 px-2 py-0.5">
              {current.case.mode === "work" ? "角色助手" : "沉浸聊天"}
            </span>
          )}
        </div>
        {current.case.prehistory.length > 0 && (
          <div className="flex flex-col gap-1">
            {current.case.prehistory.map((entry, index) => (
              <p
                key={`${entry.speaker}-${index}`}
                className={`max-w-[90%] whitespace-pre-wrap rounded-xl px-2.5 py-1.5 text-xs leading-relaxed ${
                  entry.speaker === "user"
                    ? "self-end bg-accent/10 text-ink/80"
                    : "bg-canvas/60 text-muted"
                }`}
              >
                {entry.text}
              </p>
            ))}
          </div>
        )}
        {current.case.userMessages.map((message, index) => (
          <p
            key={`current-${index}`}
            className="max-w-[90%] self-end whitespace-pre-wrap rounded-xl bg-accent/15 px-2.5 py-1.5 text-sm leading-relaxed text-ink"
          >
            {message}
          </p>
        ))}
      </section>

      <div className="flex flex-col gap-2">
        {current.candidates.map((candidate, index) => (
          <button
            key={candidate.sampleId}
            type="button"
            onClick={() => setPreference(index === 0 ? "left" : "right")}
            aria-pressed={preference === (index === 0 ? "left" : "right")}
            className={`flex gap-2 rounded-2xl px-3 py-2.5 text-left transition-colors ${
              preference === (index === 0 ? "left" : "right")
                ? "bg-accent/10 text-ink"
                : "bg-panel/70 text-ink/90 hover:bg-panel"
            }`}
          >
            <span className="shrink-0 text-xs font-medium text-muted">
              {index === 0 ? "A" : "B"}
            </span>
            <span className="whitespace-pre-wrap text-[15px] leading-relaxed">
              {candidate.text}
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5 text-xs">
        {(["left", "right", "both", "neither", "skip"] as EvalPreference[]).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setPreference(option)}
            aria-pressed={preference === option}
            className={`rounded-full px-2.5 py-1 transition-colors ${
              preference === option ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
            }`}
          >
            {PREFERENCE_LABELS[option]}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5 text-xs">
        {evalRatingTagSchema.options.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() =>
              setTags((current) =>
                current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag],
              )
            }
            aria-pressed={tags.includes(tag)}
            className={`rounded-full px-2.5 py-1 transition-colors ${
              tags.includes(tag) ? "bg-panel text-ink" : "text-muted hover:text-ink"
            }`}
          >
            {tag}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => setDetailsOpen((current) => !current)}
        className="self-start text-xs text-muted transition-colors hover:text-ink"
      >
        {detailsOpen ? "收起细节" : "补充细节（可选）"}
      </button>
      {detailsOpen && (
        <div className="flex flex-col gap-3 rounded-2xl bg-panel/60 p-3 text-xs">
          {SCORE_KEYS.map((key) => (
            <div key={key} className="flex items-center gap-2">
              <span className="w-16 shrink-0 text-muted">{SCORE_LABELS[key]}</span>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() =>
                      setScores((current) => {
                        const next = { ...current };
                        if (next[key] === value) delete next[key];
                        else next[key] = value;
                        return next;
                      })
                    }
                    aria-pressed={scores[key] === value}
                    className={`size-6 rounded-full text-[11px] transition-colors ${
                      scores[key] === value
                        ? "bg-accent/20 text-accent"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <textarea
            value={rewrite}
            onChange={(event) => setRewrite(event.target.value)}
            maxLength={500}
            rows={2}
            placeholder="写下自己会怎么改（可选）"
            className="w-full resize-none rounded-xl bg-canvas/60 px-2.5 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
        </div>
      )}

      {submit.error !== null && <ErrorBar message={submit.error.message} />}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={submitRating}
          disabled={preference === null || submit.isPending}
          className="rounded-full bg-accent/15 px-4 py-1.5 text-sm text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
        >
          {submit.isPending ? "保存中" : "提交"}
        </button>
        {lastActiveRating !== undefined && (
          <button
            type="button"
            onClick={() =>
              revoke.mutate(lastActiveRating.id, {
                onSuccess: () => {
                  void next.refetch();
                },
              })
            }
            disabled={revoke.isPending}
            className="text-xs text-muted transition-colors hover:text-danger disabled:opacity-40"
          >
            撤销上一题
          </button>
        )}
      </div>
    </div>
  );
}

function Finished({ runId }: { runId: string }) {
  const summary = useEvalSummary(runId);
  return (
    <div className="flex flex-col gap-3 pt-6">
      <p className="text-sm text-ink">这个运行的题目已经全部评完。</p>
      {summary.isPending ? (
        <LoadingDots />
      ) : summary.error !== null ? (
        <ErrorBar message={summary.error.message} />
      ) : summary.data !== undefined ? (
        <SummaryView summary={summary.data} />
      ) : null}
      <Link to="/eval" className="text-xs text-muted transition-colors hover:text-ink">
        返回运行列表
      </Link>
    </div>
  );
}

function SummaryView({
  summary,
}: {
  summary: NonNullable<ReturnType<typeof useEvalSummary>["data"]>;
}) {
  const preferences = Object.entries(summary.preferenceCounts).filter(([, count]) => count > 0);
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-panel/60 p-3 text-xs">
      <p className="text-muted">
        已评 {summary.ratedCases} / {summary.totalCases} 题
      </p>
      <div className="flex flex-wrap gap-2">
        {preferences.map(([key, count]) => (
          <span key={key} className="rounded-full bg-canvas/70 px-2 py-0.5 text-ink/80">
            {PREFERENCE_LABELS[key as EvalPreference]} × {count}
          </span>
        ))}
      </div>
      <ul className="flex flex-col gap-1">
        {summary.byCharacter.map((character) => (
          <li key={character.characterName} className="flex justify-between text-ink/80">
            <span>{character.characterName}</span>
            <span className="tabular-nums text-muted">
              {character.rated} / {character.cases}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1">
        {SCORE_KEYS.map((key) => {
          const values = summary.scores[key];
          if (values.length === 0) return null;
          const average = values.reduce((total, value) => total + value, 0) / values.length;
          return (
            <p key={key} className="text-muted">
              {SCORE_LABELS[key]}：{average.toFixed(1)} · {values.length} 次（原始{" "}
              {values.join("、")}）
            </p>
          );
        })}
      </div>
    </section>
  );
}
