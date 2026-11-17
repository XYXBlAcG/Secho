import type { CharacterDto, ConversationDto } from "@secho/contracts";
import {
  CONVERSATION_MODE_LABELS,
  conversationPreview,
  conversationTitle,
} from "../lib/conversations.ts";
import { formatConversationTime } from "../lib/time.ts";

interface ConversationListProps {
  conversations: ConversationDto[];
  characters: ReadonlyMap<string, CharacterDto>;
  activeConversationId?: string;
  showTitle?: boolean;
  onSelect: (conversationId: string) => void;
}

export function ConversationList({
  conversations,
  characters,
  activeConversationId,
  showTitle = true,
  onSelect,
}: ConversationListProps) {
  return (
    <ul className="flex flex-col">
      {conversations.map((conversation) => {
        const active = conversation.id === activeConversationId;
        const lastActivityAt = conversation.lastMessageAt ?? conversation.createdAt;
        return (
          <li key={conversation.id}>
            <button
              type="button"
              onClick={() => onSelect(conversation.id)}
              aria-current={active ? "true" : undefined}
              className={`flex w-full flex-col gap-0.5 rounded-xl px-3 py-2.5 text-left transition-colors ${
                active ? "bg-panel text-accent" : "text-ink hover:bg-panel/60"
              }`}
            >
              <span className="flex items-baseline gap-3">
                {showTitle && (
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {conversationTitle(conversation, characters)}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted">
                  {conversationPreview(conversation)}
                </span>
                <span className="shrink-0 rounded-full bg-canvas/60 px-1.5 py-0.5 text-[10px] text-muted">
                  {CONVERSATION_MODE_LABELS[conversation.mode]}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted/70">
                  {formatConversationTime(lastActivityAt)}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
