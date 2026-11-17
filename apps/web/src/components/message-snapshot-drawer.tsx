import { SPEECH_ACT_LABELS } from "@secho/contracts";
import { useEffect } from "react";
import { Navigate } from "react-router";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { resolveSnapshotMemories } from "../lib/memory.ts";
import { groupSelectionsByCategory } from "../lib/persona.ts";
import { useAttributeCatalog, useMemories, useMessageSnapshot } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";

interface MessageSnapshotDrawerProps {
  conversationId: string;
  characterId: string;
  messageId: string | null;
  onClose: () => void;
}

export function MessageSnapshotDrawer({
  conversationId,
  characterId,
  messageId,
  onClose,
}: MessageSnapshotDrawerProps) {
  useEffect(() => {
    if (messageId === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [messageId, onClose]);

  if (messageId === null) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex items-end justify-end">
      <aside
        role="dialog"
        aria-label="消息详情"
        className="pointer-events-auto flex max-h-[78dvh] w-full flex-col overflow-y-auto rounded-t-2xl bg-panel shadow-2xl shadow-black/40 sm:h-full sm:max-h-none sm:w-[420px] sm:rounded-none sm:rounded-l-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-panel/95 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-2 backdrop-blur-sm">
          <p className="text-sm font-medium text-ink">消息详情</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭详情"
            className="flex size-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas/60 hover:text-ink"
          >
            ×
          </button>
        </div>
        <SnapshotPanel
          conversationId={conversationId}
          characterId={characterId}
          messageId={messageId}
        />
      </aside>
    </div>
  );
}

function SnapshotPanel({
  conversationId,
  characterId,
  messageId,
}: {
  conversationId: string;
  characterId: string;
  messageId: string;
}) {
  const snapshot = useMessageSnapshot(conversationId, messageId);
  const catalog = useAttributeCatalog();
  const memories = useMemories(characterId, characterId.length > 0);

  if (isUnauthorizedError(snapshot.error)) return <Navigate to="/login" replace />;

  if (snapshot.isPending) {
    return (
      <div className="flex flex-1 items-center justify-center py-20 text-muted">
        <LoadingDots />
      </div>
    );
  }

  if (snapshot.error !== null) {
    return (
      <div className="p-4">
        <ErrorBar
          message={snapshot.error.message}
          action="重试"
          onAction={() => {
            void snapshot.refetch();
          }}
        />
      </div>
    );
  }

  const detail = snapshot.data;
  const plan = detail.attributePlan;
  const groups = groupSelectionsByCategory(
    plan?.selections ?? [],
    catalog.data?.categoryLabels ?? {},
  );
  const softConflicts = plan?.conflicts.filter((conflict) => conflict.kind === "soft") ?? [];
  const promptRatio =
    detail.tokenCounts.contextWindow > 0
      ? Math.min(
          100,
          Math.round((detail.tokenCounts.prompt / detail.tokenCounts.contextWindow) * 100),
        )
      : 0;
  const memoryIds = detail.memoryIds;
  const usedMemories = resolveSnapshotMemories(memoryIds, memories.data ?? []);

  return (
    <div className="flex flex-col gap-5 px-4 pb-6 pt-2">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <dt className="text-muted">模型</dt>
        <dd className="break-all text-ink/90">{detail.model}</dd>
        <dt className="text-muted">模板版本</dt>
        <dd className="break-all text-ink/90">{detail.templateVersion}</dd>
        <dt className="text-muted">快照哈希</dt>
        <dd className="break-all font-mono text-[11px] text-ink/70">{detail.hash}</dd>
      </dl>

      <section aria-label="Token 分布" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-muted">Prompt</span>
          <span className="tabular-nums text-ink/90">{detail.tokenCounts.prompt} tok</span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-canvas/70">
          <div className="h-full rounded-full bg-accent/70" style={{ width: `${promptRatio}%` }} />
        </div>
        <div className="flex items-baseline justify-between text-[11px] text-muted">
          <span>上下文 {detail.tokenCounts.contextWindow}</span>
          <span>预留输出 {detail.tokenCounts.reservedOutput}</span>
        </div>
      </section>

      {detail.policy !== undefined && detail.policy !== null ? (
        <section aria-label="本轮策略" className="flex flex-col gap-1.5 text-xs">
          <p className="text-[11px] text-muted">本轮策略</p>
          <p className="text-ink/90">
            理解：
            {detail.policy.speechActs.length === 0
              ? "保留不确定性"
              : detail.policy.speechActs.map((act) => SPEECH_ACT_LABELS[act]).join("、")}
          </p>
          {detail.policy.strategyId !== null && (
            <p className="text-ink/90">人物策略：{detail.policy.strategyId}</p>
          )}
          {detail.policy.register !== null && (
            <p className="text-ink/90">语域：{detail.policy.register}</p>
          )}
          {detail.policy.sayIntention !== null && (
            <p className="text-ink/90">心意：{detail.policy.sayIntention ? "明说" : "留白"}</p>
          )}
          {detail.policy.factRefs.length > 0 && (
            <p className="text-ink/90">必须引用：{detail.policy.factRefs.join("；")}</p>
          )}
        </section>
      ) : null}

      {detail.trace?.some((item) => item.kind === "tool") ? (
        <details className="text-xs text-ink/90">
          <summary className="cursor-pointer text-muted">联网记录</summary>
          <div className="mt-2 flex flex-col gap-3">
            {detail.trace
              .filter((item) => item.kind === "tool")
              .map((item, index) => (
                <details key={index}>
                  <summary className="cursor-pointer">
                    {item.name === "web_search"
                      ? "搜索"
                      : item.name === "read_web_page"
                        ? "读取网页"
                        : item.name}
                    {item.isError ? " · 失败" : ""}
                  </summary>
                  <pre className="my-2 whitespace-pre-wrap break-words font-mono text-[11px]">
                    {item.arguments}
                  </pre>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-[11px] text-muted">
                    {item.output}
                  </pre>
                </details>
              ))}
          </div>
        </details>
      ) : null}

      <section aria-label="属性计划" className="flex flex-col gap-2">
        <p className="text-[11px] text-muted">属性</p>
        {plan === null ? (
          <p className="text-sm text-muted">该消息没有属性快照</p>
        ) : plan.selections.length === 0 ? (
          <p className="text-sm text-muted">本次没有入选属性</p>
        ) : (
          <>
            {groups.map((group) => (
              <div key={group.category} className="flex flex-col gap-1">
                <p className="text-[11px] text-muted">{group.label}</p>
                <ul className="flex flex-col gap-1">
                  {group.items.map((item) => (
                    <li
                      key={item.attributeId}
                      className="flex items-baseline justify-between gap-3 rounded-xl bg-canvas/50 px-2.5 py-1.5"
                    >
                      <span className="shrink-0 text-xs text-ink/90">{item.name}</span>
                      <span className="text-right text-[11px] leading-snug text-muted">
                        {item.bandText}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {softConflicts.length > 0 && (
              <ul className="flex flex-col gap-1">
                {softConflicts.map((conflict) => (
                  <li
                    key={conflict.attributes.join("-")}
                    className="text-[11px] leading-snug text-accent"
                  >
                    {conflict.note}
                  </li>
                ))}
              </ul>
            )}
            {plan.dropped.length > 0 && (
              <p className="text-[11px] text-muted">已裁剪 {plan.dropped.length} 项</p>
            )}
          </>
        )}
      </section>

      <section aria-label="记忆" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <p className="text-[11px] text-muted">记忆</p>
          {memoryIds.length > 0 && (
            <span className="text-[11px] tabular-nums text-muted">{memoryIds.length} 条</span>
          )}
        </div>
        {memoryIds.length === 0 ? (
          <p className="text-sm text-muted">本轮没有使用记忆</p>
        ) : (
          usedMemories.length > 0 && (
            <ul className="flex flex-col gap-1">
              {usedMemories.map((memory) => (
                <li
                  key={memory.id}
                  className="whitespace-pre-wrap break-words rounded-xl bg-canvas/50 px-2.5 py-1.5 text-xs leading-snug text-ink/90"
                >
                  {memory.content}
                </li>
              ))}
            </ul>
          )
        )}
      </section>
    </div>
  );
}
