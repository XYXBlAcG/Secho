import type { CharacterDto } from "@secho/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { authClient } from "../lib/auth-client.ts";
import { useCharacters, useCreateConversation } from "../lib/queries.ts";
import { CharacterForm } from "../components/character-form.tsx";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";

export function CharactersPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const characters = useCharacters();
  const createConversation = useCreateConversation();
  const [creating, setCreating] = useState(false);

  const startChat = (characterId: string) => {
    createConversation.mutate(
      { characterId },
      {
        onSuccess: (conversation) => {
          void navigate(`/chat/${conversation.id}`);
        },
      },
    );
  };

  const signOut = async () => {
    await authClient.signOut();
    queryClient.clear();
    await navigate("/login", { replace: true });
  };

  if (isUnauthorizedError(characters.error)) return <Navigate to="/login" replace />;

  const userLabel = session.data?.user.name ?? session.data?.user.email ?? "";
  const startingCharacterId = createConversation.isPending
    ? createConversation.variables?.characterId
    : undefined;

  const renderCharacter = (character: CharacterDto) => (
    <li key={character.id} className="rounded-2xl bg-panel/70 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{character.name}</p>
          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">
            {character.currentVersion.core.description}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <button
            type="button"
            onClick={() => startChat(character.id)}
            disabled={createConversation.isPending}
            className="rounded-full bg-accent/10 px-3.5 py-1.5 text-sm text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
          >
            {startingCharacterId === character.id ? "创建中" : "开始聊天"}
          </button>
          <Link
            to={`/studio/${character.id}`}
            className="rounded-full px-3 py-1 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            编辑人设
          </Link>
        </div>
      </div>
    </li>
  );

  return (
    <main className="min-h-dvh pb-16">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3">
          <span className="text-xs font-semibold tracking-[0.3em] text-ink/70">SECHO</span>
          <div className="flex min-w-0 items-center gap-3 text-sm text-muted">
            <span className="max-w-40 truncate">{userLabel}</span>
            <button
              type="button"
              onClick={() => {
                void signOut();
              }}
              className="shrink-0 transition-colors hover:text-ink"
            >
              退出
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto w-full max-w-2xl px-4">
        <div className="flex items-center justify-between py-4">
          <h1 className="text-lg font-semibold text-ink">角色</h1>
          {!creating && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="rounded-full px-3 py-1.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink"
            >
              新建角色
            </button>
          )}
        </div>

        {creating && (
          <div className="mb-3">
            <CharacterForm onDone={() => setCreating(false)} />
          </div>
        )}

        {createConversation.error !== null && (
          <div className="mb-3">
            <ErrorBar message={createConversation.error.message} />
          </div>
        )}

        {characters.isPending ? (
          <div className="flex justify-center py-24 text-muted">
            <LoadingDots />
          </div>
        ) : characters.error !== null ? (
          <ErrorBar
            message={characters.error.message}
            action="重试"
            onAction={() => {
              void characters.refetch();
            }}
          />
        ) : characters.data.length === 0 ? (
          !creating && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="mt-10 flex w-full flex-col items-center gap-3 rounded-2xl bg-panel/60 px-6 py-14 text-muted transition-colors hover:bg-panel hover:text-ink"
            >
              <span className="flex size-10 items-center justify-center rounded-full bg-accent/15 text-xl text-accent">
                +
              </span>
              <span className="text-sm">创建第一个角色</span>
            </button>
          )
        ) : (
          <ul className="flex flex-col gap-2">{characters.data.map(renderCharacter)}</ul>
        )}
      </section>
    </main>
  );
}
