import type { ChatMode } from "@secho/contracts";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { conversationsForCharacter } from "../lib/conversations.ts";
import { useCharacters, useConversations, useCreateConversation } from "../lib/queries.ts";
import { ConversationList } from "./conversation-list.tsx";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";

interface ConversationSwitcherProps {
  characterId: string;
  conversationId: string;
  mode: ChatMode;
}

export function ConversationSwitcher({
  characterId,
  conversationId,
  mode,
}: ConversationSwitcherProps) {
  const navigate = useNavigate();
  const conversations = useConversations();
  const characters = useCharacters();
  const createConversation = useCreateConversation();
  const [open, setOpen] = useState(false);
  const characterMap = new Map(
    (characters.data ?? []).map((character) => [character.id, character]),
  );
  const items = conversationsForCharacter(conversations.data ?? [], characterId);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  const select = (targetId: string) => {
    setOpen(false);
    if (targetId !== conversationId) void navigate(`/chat/${targetId}`);
  };

  const startConversation = () => {
    createConversation.mutate(
      { characterId, mode },
      {
        onSuccess: (conversation) => {
          setOpen(false);
          void navigate(`/chat/${conversation.id}`);
        },
      },
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="历史对话"
        className="shrink-0 rounded-full px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
      >
        历史
      </button>

      {open && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-end justify-end">
          <aside
            role="dialog"
            aria-label="历史对话"
            className="pointer-events-auto flex max-h-[72dvh] w-full flex-col overflow-y-auto rounded-t-2xl bg-panel px-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 shadow-2xl shadow-black/40 sm:h-full sm:max-h-none sm:w-[360px] sm:rounded-none sm:rounded-l-2xl"
          >
            <div className="flex items-center justify-between gap-2 px-1 pb-2">
              <p className="text-sm font-medium text-ink">历史对话</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭历史对话"
                className="flex size-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas/60 hover:text-ink"
              >
                ×
              </button>
            </div>

            {conversations.isPending ? (
              <div className="flex justify-center py-10 text-muted">
                <LoadingDots />
              </div>
            ) : conversations.error !== null ? (
              <ErrorBar
                message={conversations.error.message}
                action="重试"
                onAction={() => {
                  void conversations.refetch();
                }}
              />
            ) : (
              <ConversationList
                conversations={items}
                characters={characterMap}
                activeConversationId={conversationId}
                showTitle={false}
                onSelect={select}
              />
            )}

            {createConversation.error !== null && (
              <div className="pt-2">
                <ErrorBar message={createConversation.error.message} />
              </div>
            )}

            <div className="mt-auto flex items-center justify-between gap-3 px-1 pt-3 text-xs">
              <Link
                to="/conversations"
                onClick={() => setOpen(false)}
                className="text-muted transition-colors hover:text-ink"
              >
                全部对话
              </Link>
              <button
                type="button"
                onClick={startConversation}
                disabled={createConversation.isPending}
                className="rounded-full bg-accent/10 px-3.5 py-1.5 text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
              >
                {createConversation.isPending ? "创建中" : "新对话"}
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
