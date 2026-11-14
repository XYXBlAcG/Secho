import type { AttributeCategory, AttributeWeights } from "@secho/contracts";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router";
import { CharacterAddressField } from "../components/character-address-field.tsx";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";
import { PersonaEditPanel } from "../components/persona-edit-panel.tsx";
import { VersionCompare } from "../components/version-compare.tsx";
import { isUnauthorizedError } from "../lib/api-error.ts";
import {
  mergeImportedAttributeWeights,
  readCharacterImportNavigationState,
} from "../lib/character-card.ts";
import {
  buildCategoryViews,
  groupSelectionsByCategory,
  isDirty,
  readWeight,
  writeWeight,
} from "../lib/persona.ts";
import {
  useActivateCharacterVersion,
  useAttributeCatalog,
  useCharacter,
  useCharacterVersions,
  useCreateCharacterVersion,
  usePreviewPersona,
} from "../lib/queries.ts";

const SCENARIOS = [
  { id: "first_meet", label: "初见", text: "你好，初次见面。我叫林夕，今天刚搬到你隔壁。" },
  { id: "compliment", label: "被夸", text: "你今天看起来状态很好，刚才说话的样子也很温柔。" },
  { id: "cold_shoulder", label: "被冷落", text: "……算了，你好像不太想理我，我先走了。" },
] as const;

type ScenarioId = (typeof SCENARIOS)[number]["id"];

const EMPTY_WEIGHTS: AttributeWeights = {};

const VERSION_TIME_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatVersionTime(iso: string): string {
  return VERSION_TIME_FORMAT.format(new Date(iso));
}

interface WeightDraft {
  versionId: string;
  weights: AttributeWeights;
}

export function StudioRoute() {
  const { characterId } = useParams();
  if (!characterId) return <Navigate to="/" replace />;
  return <StudioPage characterId={characterId} />;
}

function StudioPage({ characterId }: { characterId: string }) {
  const location = useLocation();
  const character = useCharacter(characterId);
  const catalog = useAttributeCatalog();
  const versions = useCharacterVersions(characterId);
  const createVersion = useCreateCharacterVersion(characterId);
  const activateVersion = useActivateCharacterVersion(characterId);
  const [importState] = useState(() => readCharacterImportNavigationState(location.state));
  const [importNoticeVisible, setImportNoticeVisible] = useState(importState !== null);
  const [draft, setDraft] = useState<WeightDraft | null>(null);
  const [category, setCategory] = useState<AttributeCategory>("personality");
  const [scenarioId, setScenarioId] = useState<ScenarioId>("first_meet");
  const [previewWeights, setPreviewWeights] = useState<AttributeWeights | null>(null);
  const [compareVersionId, setCompareVersionId] = useState<string | null>(null);
  const previewVersionRef = useRef<string | null>(null);

  const currentVersion = character.data?.currentVersion;
  const savedWeights = currentVersion?.attributeWeights ?? EMPTY_WEIGHTS;
  const weights =
    currentVersion !== undefined && draft !== null && draft.versionId === currentVersion.id
      ? draft.weights
      : savedWeights;
  const dirty = currentVersion !== undefined && isDirty(weights, currentVersion.attributeWeights);
  const scenario = SCENARIOS.find((item) => item.id === scenarioId) ?? SCENARIOS[0];

  useEffect(() => {
    if (currentVersion === undefined) return;
    if (previewVersionRef.current !== currentVersion.id) {
      previewVersionRef.current = currentVersion.id;
      setPreviewWeights(weights);
      return;
    }
    const timer = setTimeout(() => setPreviewWeights(weights), 600);
    return () => clearTimeout(timer);
  }, [weights, currentVersion]);

  const preview = usePreviewPersona(
    characterId,
    previewWeights ?? EMPTY_WEIGHTS,
    scenario.text,
    previewWeights !== null,
  );
  const compareVersion = versions.data?.find((version) => version.id === compareVersionId);

  useEffect(() => {
    if (currentVersion === undefined || importState === null) return;
    setDraft((current) =>
      current === null
        ? {
            versionId: currentVersion.id,
            weights: mergeImportedAttributeWeights(
              currentVersion.attributeWeights,
              importState.suggestedAttributeWeights,
            ),
          }
        : current,
    );
  }, [currentVersion, importState]);

  const changeWeight = (attributeId: string, weight: number) => {
    if (currentVersion === undefined) return;
    setDraft({
      versionId: currentVersion.id,
      weights: writeWeight(weights, attributeId, { weight }),
    });
  };

  const toggleLock = (attributeId: string) => {
    if (currentVersion === undefined) return;
    setDraft({
      versionId: currentVersion.id,
      weights: writeWeight(weights, attributeId, {
        locked: !readWeight(weights, attributeId).locked,
      }),
    });
  };

  const reset = () => {
    setDraft(null);
    setImportNoticeVisible(false);
  };

  const save = () => {
    if (currentVersion === undefined) return;
    createVersion.mutate(
      { core: currentVersion.core, attributeWeights: weights },
      { onSuccess: () => setImportNoticeVisible(false) },
    );
  };

  const activate = (versionId: string) => {
    activateVersion.mutate(versionId);
  };

  if (
    isUnauthorizedError(character.error) ||
    isUnauthorizedError(catalog.error) ||
    isUnauthorizedError(versions.error) ||
    isUnauthorizedError(preview.error)
  ) {
    return <Navigate to="/login" replace />;
  }

  if (character.isPending || catalog.isPending) {
    return (
      <main className="flex min-h-dvh items-center justify-center text-muted">
        <LoadingDots />
      </main>
    );
  }

  if (character.data === undefined || catalog.data === undefined) {
    return (
      <main className="flex min-h-dvh items-center justify-center px-6">
        <ErrorBar
          message={character.error?.message ?? catalog.error?.message ?? "加载失败"}
          action="重试"
          onAction={() => {
            void character.refetch();
            void catalog.refetch();
          }}
        />
      </main>
    );
  }

  if (currentVersion === undefined) return <Navigate to="/" replace />;

  const labels = catalog.data.categoryLabels;
  const categoryViews = buildCategoryViews(
    catalog.data.definitions,
    labels,
    catalog.data.categoryBudgets,
    weights,
  );
  const definitions = catalog.data.definitions.filter(
    (definition) => definition.category === category,
  );
  const plan = preview.data?.attributePlan;
  const selectionGroups = groupSelectionsByCategory(plan?.selections ?? [], labels);
  const softConflicts = plan?.conflicts.filter((conflict) => conflict.kind === "soft") ?? [];
  const droppedCount = plan?.dropped.length ?? 0;

  return (
    <main className="min-h-dvh pb-10">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.6rem)] pb-2.5">
          <Link
            to="/"
            aria-label="返回角色"
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            ←
          </Link>
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
            {character.data.name}
            <span className="ml-2 text-xs font-normal text-muted">v{currentVersion.version}</span>
          </p>
          <Link
            to={`/persona/${characterId}`}
            className="shrink-0 rounded-full px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            关系
          </Link>
          <Link
            to={`/memory/${characterId}`}
            className="shrink-0 rounded-full px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            记忆
          </Link>
          <button
            type="button"
            onClick={reset}
            disabled={!dirty || createVersion.isPending}
            className="shrink-0 rounded-full px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-30"
          >
            重置
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!dirty || createVersion.isPending}
            className="shrink-0 rounded-full bg-accent px-3.5 py-1.5 text-xs font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-30"
          >
            {createVersion.isPending ? "保存中" : "保存为新版本"}
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl px-3">
        <div className="pt-2">
          <CharacterAddressField characterId={characterId} />
        </div>

        {(importNoticeVisible || (importState !== null && importState.warnings.length > 0)) && (
          <div className="flex flex-col gap-1 pt-2">
            {importNoticeVisible && (
              <p className="text-xs text-muted">已按角色卡推荐属性，确认后保存</p>
            )}
            {importState !== null && importState.warnings.length > 0 && (
              <details className="text-xs text-muted">
                <summary className="w-fit cursor-pointer select-none">
                  导入提示 {importState.warnings.length} 条
                </summary>
                <ul className="mt-1 flex flex-col gap-0.5 pl-4">
                  {importState.warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`} className="list-disc break-words">
                      {warning}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {createVersion.error !== null && (
          <div className="pt-2">
            <ErrorBar
              message={createVersion.error.message}
              onClose={() => {
                createVersion.reset();
              }}
            />
          </div>
        )}

        <div className="flex flex-col gap-5 pt-3 lg:flex-row lg:items-start lg:gap-8">
          <section aria-label="属性" className="min-w-0 flex-1">
            <div className="flex flex-col gap-3 lg:flex-row lg:gap-5">
              <nav
                aria-label="属性分类"
                className="flex gap-1 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] lg:w-32 lg:shrink-0 lg:flex-col lg:overflow-visible lg:pb-0 [&::-webkit-scrollbar]:hidden"
              >
                {categoryViews.map((view) => {
                  const active = view.category === category;
                  return (
                    <button
                      key={view.category}
                      type="button"
                      onClick={() => setCategory(view.category)}
                      aria-pressed={active}
                      className={`flex shrink-0 items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors lg:w-full ${
                        active ? "bg-panel text-ink" : "text-muted hover:bg-panel/60 hover:text-ink"
                      }`}
                    >
                      <span>{view.label}</span>
                      <span className="text-[11px] tabular-nums text-muted">
                        {view.activeCount} · {view.budget}%
                      </span>
                    </button>
                  );
                })}
              </nav>

              <ul className="min-w-0 flex-1">
                {definitions.map((definition) => {
                  const setting = readWeight(weights, definition.id);
                  return (
                    <li key={definition.id} className="py-3">
                      <div className="flex items-baseline gap-3">
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-sm ${setting.weight > 0 ? "text-ink" : "text-muted"}`}
                          >
                            {definition.names.zh}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-muted/80">
                            {definition.description}
                          </p>
                        </div>
                        <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted">
                          {setting.weight}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleLock(definition.id)}
                          aria-pressed={setting.locked}
                          aria-label={
                            setting.locked
                              ? `解锁${definition.names.zh}`
                              : `锁定${definition.names.zh}`
                          }
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                            setting.locked
                              ? "bg-accent/15 text-accent"
                              : "text-muted/60 hover:bg-panel hover:text-muted"
                          }`}
                        >
                          锁
                        </button>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={setting.weight}
                        onChange={(event) =>
                          changeWeight(definition.id, Number(event.target.value))
                        }
                        aria-label={`${definition.names.zh}权重`}
                        className="mt-2 h-1 w-full cursor-pointer accent-accent"
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>

          <aside aria-label="试演" className="lg:w-[360px] lg:shrink-0">
            <div className="lg:sticky lg:top-16">
              <div className="rounded-2xl bg-panel/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div
                    role="group"
                    aria-label="试演场景"
                    className="flex gap-1 rounded-full bg-canvas/60 p-0.5"
                  >
                    {SCENARIOS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setScenarioId(item.id)}
                        aria-pressed={scenarioId === item.id}
                        className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
                          scenarioId === item.id ? "bg-panel text-ink" : "text-muted hover:text-ink"
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  {preview.isFetching && <LoadingDots className="text-muted" />}
                </div>

                <div className="mt-3 min-h-24">
                  {preview.isPending ? (
                    <div className="flex justify-center py-8 text-muted">
                      <LoadingDots />
                    </div>
                  ) : preview.error !== null ? (
                    <ErrorBar
                      message={preview.error.message}
                      action="重试"
                      onAction={() => {
                        void preview.refetch();
                      }}
                    />
                  ) : preview.data !== undefined ? (
                    <div className="flex flex-col gap-3">
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink/90">
                        {preview.data.reply}
                      </p>
                      {selectionGroups.length > 0 && (
                        <div className="flex flex-col gap-2">
                          {selectionGroups.map((group) => (
                            <div key={group.category} className="flex flex-col gap-1">
                              <p className="text-[11px] text-muted">{group.label}</p>
                              <ul className="flex flex-wrap gap-1">
                                {group.items.map((item) => (
                                  <li
                                    key={item.attributeId}
                                    className="rounded-full bg-canvas/60 px-2 py-0.5 text-[11px] text-ink/80"
                                  >
                                    {item.name}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                      {softConflicts.length > 0 && (
                        <ul className="flex flex-col gap-1">
                          {softConflicts.map((conflict) => (
                            <li
                              key={conflict.attributes.join("-")}
                              className="text-[11px] leading-snug text-accent/80"
                            >
                              {conflict.note}
                            </li>
                          ))}
                        </ul>
                      )}
                      {droppedCount > 0 && (
                        <p className="text-[11px] text-muted">已裁剪 {droppedCount} 项</p>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </aside>
        </div>

        <section aria-label="自然语言调整" className="mt-8 max-w-xl">
          <PersonaEditPanel
            characterId={characterId}
            weights={weights}
            onApply={(next) => setDraft({ versionId: currentVersion.id, weights: next })}
          />
        </section>

        <section aria-label="版本" className="mt-8">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted">版本</p>
            {versions.isPending && <LoadingDots className="text-muted" />}
          </div>
          {versions.error !== null && (
            <div className="mt-2">
              <ErrorBar
                message={versions.error.message}
                action="重试"
                onAction={() => {
                  void versions.refetch();
                }}
              />
            </div>
          )}
          {activateVersion.error !== null && (
            <div className="mt-2">
              <ErrorBar
                message={activateVersion.error.message}
                onClose={() => {
                  activateVersion.reset();
                }}
              />
            </div>
          )}
          {versions.data !== undefined && (
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
              {versions.data.map((version) => {
                const isCurrent = currentVersion.id === version.id;
                const activating =
                  activateVersion.isPending && activateVersion.variables === version.id;
                return (
                  <li key={version.id} className="flex items-center gap-2">
                    <span className={`text-sm ${isCurrent ? "text-ink" : "text-muted"}`}>
                      v{version.version}
                    </span>
                    <span className="text-[11px] text-muted/60">
                      {formatVersionTime(version.createdAt)}
                    </span>
                    {isCurrent ? (
                      <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                        当前
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => activate(version.id)}
                        disabled={activateVersion.isPending}
                        className="rounded-full px-2 py-0.5 text-[11px] text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
                      >
                        {activating ? "切换中" : "激活"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setCompareVersionId((current) =>
                          current === version.id ? null : version.id,
                        )
                      }
                      aria-pressed={compareVersionId === version.id}
                      className="rounded-full px-2 py-0.5 text-[11px] text-muted/60 transition-colors hover:bg-panel hover:text-ink"
                    >
                      {compareVersionId === version.id ? "收起" : "对比"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {compareVersion !== undefined && (
            <VersionCompare
              version={compareVersion}
              currentVersion={currentVersion}
              definitions={catalog.data.definitions}
              onClose={() => setCompareVersionId(null)}
            />
          )}
        </section>
      </div>
    </main>
  );
}
