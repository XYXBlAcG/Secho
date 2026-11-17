import { Link, Navigate, useNavigate, useParams } from "react-router";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { MemoryItem } from "../components/memory-item.tsx";
import { ProfileReviewPanel } from "../components/profile-review-panel.tsx";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { groupMemoriesByKind } from "../lib/memory.ts";
import { visibleProfileReviews } from "../lib/profile-review.ts";
import {
  useAcceptProfileReview,
  useCharacter,
  useCreateConversation,
  useDeleteMemory,
  useDismissProfileReview,
  useMemories,
  useProfileReviews,
  useUpdateMemory,
} from "../lib/queries.ts";

export function MemoryRoute() {
  const { characterId } = useParams();
  if (!characterId) return <Navigate to="/" replace />;
  return <MemoryPage characterId={characterId} />;
}

function MemoryPage({ characterId }: { characterId: string }) {
  const navigate = useNavigate();
  const character = useCharacter(characterId);
  const memories = useMemories(characterId);
  const profileReviews = useProfileReviews(characterId);
  const createConversation = useCreateConversation();
  const updateMemory = useUpdateMemory(characterId);
  const deleteMemory = useDeleteMemory(characterId);
  const acceptProfileReview = useAcceptProfileReview(characterId);
  const dismissProfileReview = useDismissProfileReview(characterId);

  if (
    isUnauthorizedError(character.error) ||
    isUnauthorizedError(memories.error) ||
    isUnauthorizedError(profileReviews.error)
  ) {
    return <Navigate to="/login" replace />;
  }

  const startChat = () => {
    createConversation.mutate(
      { characterId, mode: "companion" },
      {
        onSuccess: (conversation) => {
          void navigate(`/chat/${conversation.id}`);
        },
      },
    );
  };

  const groups = groupMemoriesByKind(memories.data ?? []);
  const pendingReviews = visibleProfileReviews(profileReviews.data ?? []);
  const reviewingId =
    (acceptProfileReview.isPending
      ? acceptProfileReview.variables
      : dismissProfileReview.isPending
        ? dismissProfileReview.variables
        : null) ?? null;
  const profileReviewError = acceptProfileReview.error ?? dismissProfileReview.error;

  return (
    <main className="min-h-dvh pb-16">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.6rem)] pb-2.5">
          <Link
            to="/"
            aria-label="返回角色"
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            ←
          </Link>
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
            {character.data?.name ?? ""}
            <span className="ml-2 text-xs font-normal text-muted">记忆</span>
          </p>
          <ThemeToggle />
        </div>
      </header>

      <section className="mx-auto w-full max-w-2xl px-3">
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

        {createConversation.error !== null && (
          <div className="pt-3">
            <ErrorBar message={createConversation.error.message} />
          </div>
        )}

        {profileReviewError !== null && (
          <div className="pt-3">
            <ErrorBar
              message={profileReviewError.message}
              onClose={() => {
                acceptProfileReview.reset();
                dismissProfileReview.reset();
              }}
            />
          </div>
        )}

        <ProfileReviewPanel
          reviews={pendingReviews}
          reviewingId={reviewingId}
          onAccept={acceptProfileReview.mutate}
          onDismiss={dismissProfileReview.mutate}
        />

        {memories.isPending ? (
          <div className="flex justify-center py-24 text-muted">
            <LoadingDots />
          </div>
        ) : memories.error !== null ? (
          <div className="pt-3">
            <ErrorBar
              message={memories.error.message}
              action="重试"
              onAction={() => {
                void memories.refetch();
              }}
            />
          </div>
        ) : memories.data.length === 0 ? (
          <div className="mt-16 flex flex-col items-center gap-4">
            <p className="text-sm text-muted">还没有记忆</p>
            <button
              type="button"
              onClick={startChat}
              disabled={createConversation.isPending}
              className="rounded-full bg-panel px-4 py-2 text-sm text-ink transition-colors hover:bg-panel/70 disabled:opacity-40"
            >
              {createConversation.isPending ? "创建中" : "去聊天"}
            </button>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.kind} aria-label={group.label} className="mt-5 first:mt-3">
              <div className="flex items-baseline justify-between px-3">
                <h2 className="text-xs text-muted">{group.label}</h2>
                <span className="text-[11px] tabular-nums text-muted/70">
                  {group.memories.length}
                </span>
              </div>
              <ul className="mt-1 flex flex-col">
                {group.memories.map((memory) => (
                  <MemoryItem
                    key={memory.id}
                    memory={memory}
                    saving={
                      updateMemory.isPending && updateMemory.variables?.memoryId === memory.id
                    }
                    deleting={deleteMemory.isPending && deleteMemory.variables === memory.id}
                    onSave={async (input) => {
                      await updateMemory.mutateAsync({ memoryId: memory.id, input });
                    }}
                    onDelete={async () => {
                      await deleteMemory.mutateAsync(memory.id);
                    }}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </section>
    </main>
  );
}
