import type { RelationshipIntent } from "@secho/contracts";
import { Link, Navigate, useParams } from "react-router";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { PersonaAdaptations } from "../components/persona-adaptations.tsx";
import { PersonaTimeline } from "../components/persona-timeline.tsx";
import { RelationshipCard } from "../components/relationship-card.tsx";
import { isUnauthorizedError } from "../lib/api-error.ts";
import {
  useCharacter,
  usePersonaState,
  useRelationship,
  useRollbackPersona,
  useUpdateRelationshipIntent,
} from "../lib/queries.ts";

export function PersonaRoute() {
  const { characterId } = useParams();
  if (!characterId) return <Navigate to="/" replace />;
  return <PersonaPage characterId={characterId} />;
}

function PersonaPage({ characterId }: { characterId: string }) {
  const character = useCharacter(characterId);
  const relationship = useRelationship(characterId);
  const personaState = usePersonaState(characterId);
  const updateIntent = useUpdateRelationshipIntent(characterId);
  const rollback = useRollbackPersona(characterId);

  if (
    isUnauthorizedError(character.error) ||
    isUnauthorizedError(relationship.error) ||
    isUnauthorizedError(personaState.error)
  ) {
    return <Navigate to="/login" replace />;
  }

  const rollingBackId = rollback.isPending ? (rollback.variables?.updateId ?? null) : null;
  const resetting = rollback.isPending && rollback.variables?.updateId === undefined;

  const selectIntent = (intent: RelationshipIntent) => {
    if (relationship.data?.intent === intent) return;
    updateIntent.mutate({ intent });
  };

  return (
    <main className="min-h-dvh pb-16">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.6rem)] pb-2.5 lg:max-w-5xl">
          <Link
            to="/"
            aria-label="返回角色"
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            ←
          </Link>
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
            {character.data?.name ?? ""}
            <span className="ml-2 text-xs font-normal text-muted">关系</span>
          </p>
          <Link
            to={`/studio/${characterId}`}
            className="shrink-0 rounded-full px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            人设
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <section className="mx-auto w-full max-w-2xl px-3 lg:max-w-5xl">
        {character.error !== null && (
          <div className="pt-3">
            <ErrorBar
              message={character.error.message}
              action="重试"
              onAction={() => {
                void character.refetch();
              }}
            />
          </div>
        )}

        {updateIntent.error !== null && (
          <div className="pt-3">
            <ErrorBar
              message={updateIntent.error.message}
              onClose={() => {
                updateIntent.reset();
              }}
            />
          </div>
        )}

        {rollback.error !== null && (
          <div className="pt-3">
            <ErrorBar
              message={rollback.error.message}
              onClose={() => {
                rollback.reset();
              }}
            />
          </div>
        )}

        <div className="flex flex-col gap-6 pt-3 lg:flex-row lg:items-start lg:gap-8">
          <div className="min-w-0 lg:w-[360px] lg:shrink-0">
            {relationship.isPending ? (
              <div className="flex justify-center py-10 text-muted">
                <LoadingDots />
              </div>
            ) : relationship.error !== null ? (
              <ErrorBar
                message={relationship.error.message}
                action="重试"
                onAction={() => {
                  void relationship.refetch();
                }}
              />
            ) : (
              <RelationshipCard
                relationship={relationship.data}
                updating={updateIntent.isPending}
                onSelectIntent={selectIntent}
              />
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-6">
            {personaState.isPending ? (
              <div className="flex justify-center py-10 text-muted">
                <LoadingDots />
              </div>
            ) : personaState.error !== null ? (
              <ErrorBar
                message={personaState.error.message}
                action="重试"
                onAction={() => {
                  void personaState.refetch();
                }}
              />
            ) : (
              <>
                <PersonaTimeline
                  entries={personaState.data.timeline}
                  rollingBackId={rollingBackId}
                  resetting={resetting}
                  onRollback={(updateId) => rollback.mutate({ updateId })}
                  onReset={() => rollback.mutate({})}
                />
                <PersonaAdaptations adaptations={personaState.data.adaptations} />
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
