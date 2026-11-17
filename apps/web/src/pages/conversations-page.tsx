import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { ConversationList } from "../components/conversation-list.tsx";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import type { ChatMode } from "@secho/contracts";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { CHAT_MODE_LABELS, sortConversationsByActivity } from "../lib/conversations.ts";
import { useCharacters, useConversations, useCreateConversation } from "../lib/queries.ts";

export function ConversationsPage() {
  const navigate = useNavigate();
  const conversations = useConversations();
  const characters = useCharacters();
  const createConversation = useCreateConversation();
  const [picking, setPicking] = useState(false);
  const [mode, setMode] = useState<ChatMode>("companion");

  if (isUnauthorizedError(conversations.error) || isUnauthorizedError(characters.error)) {
    return <Navigate to="/login" replace />;
  }

  const characterList = characters.data ?? [];
  const characterMap = new Map(characterList.map((character) => [character.id, character]));
  const items = sortConversationsByActivity(conversations.data ?? []);
  const startingCharacterId = createConversation.isPending
    ? createConversation.variables?.characterId
    : undefined;

  const startConversation = (characterId: string) => {
    createConversation.mutate(
      { characterId, mode },
      { onSuccess: (conversation) => void navigate(`/chat/${conversation.id}`) },
    );
  };

  const renderPicker = () => (
    <div className="mt-2 rounded-2xl bg-panel/70 p-3">
      <div className="flex gap-1.5 px-1 pb-2">
        {(Object.keys(CHAT_MODE_LABELS) as ChatMode[]).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setMode(option)}
            aria-pressed={mode === option}
            className={`rounded-full px-3 py-1 text-xs transition-colors ${
              mode === option ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
            }`}
          >
            {CHAT_MODE_LABELS[option]}
          </button>
        ))}
      </div>
      <p className="px-1 pb-2 text-xs text-muted">选择角色</p>
      {characterList.length === 0 ? (
        <Link
          to="/"
          className="flex items-center justify-center rounded-xl bg-canvas/60 px-3 py-3 text-sm text-muted transition-colors hover:text-ink"
        >
          创建一个角色
        </Link>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {characterList.map((character) => (
            <li key={character.id}>
              <button
                type="button"
                onClick={() => startConversation(character.id)}
                disabled={createConversation.isPending}
                className="rounded-full bg-canvas/60 px-3 py-1.5 text-sm text-ink transition-colors hover:bg-canvas disabled:opacity-40"
              >
                {startingCharacterId === character.id ? "创建中" : character.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {createConversation.error !== null && (
        <div className="mt-2">
          <ErrorBar message={createConversation.error.message} />
        </div>
      )}
    </div>
  );

  return (
    <main className="min-h-dvh pb-16">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-1 px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2">
          <Link
            to="/"
            aria-label="返回角色"
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            ←
          </Link>
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">对话</p>
          <button
            type="button"
            onClick={() => setPicking((current) => !current)}
            aria-expanded={picking}
            className="shrink-0 rounded-full px-3 py-1.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            新对话
          </button>
          <ThemeToggle />
        </div>
      </header>

      <section className="mx-auto w-full max-w-2xl px-3">
        {picking && renderPicker()}

        {conversations.isPending ? (
          <div className="flex justify-center py-24 text-muted">
            <LoadingDots />
          </div>
        ) : conversations.error !== null ? (
          <div className="pt-3">
            <ErrorBar
              message={conversations.error.message}
              action="重试"
              onAction={() => {
                void conversations.refetch();
              }}
            />
          </div>
        ) : items.length === 0 ? (
          <div className="mt-16 flex flex-col items-center gap-4">
            <p className="text-sm text-muted">还没有对话</p>
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="rounded-full bg-panel px-4 py-2 text-sm text-ink transition-colors hover:bg-panel/70"
            >
              选择角色开始
            </button>
          </div>
        ) : (
          <div className="pt-2">
            <ConversationList
              conversations={items}
              characters={characterMap}
              onSelect={(conversationId) => void navigate(`/chat/${conversationId}`)}
            />
          </div>
        )}
      </section>
    </main>
  );
}
