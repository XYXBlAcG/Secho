import type { TelegramLinkDto } from "@secho/contracts";
import { sortTelegramLinks, telegramChatLabel, telegramLinkStatusLabel } from "../lib/telegram.ts";
import { useRevokeTelegramLink } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";

interface TelegramLinkListProps {
  links: readonly TelegramLinkDto[];
}

export function TelegramLinkList({ links }: TelegramLinkListProps) {
  const revokeLink = useRevokeTelegramLink();
  const sortedLinks = sortTelegramLinks(links);

  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-xs text-muted">已绑定账号</p>
      {sortedLinks.length === 0 ? (
        <p className="px-1 text-sm text-muted">还没有绑定任何 Telegram 账号</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {sortedLinks.map((link) => (
            <li
              key={link.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-panel/70 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-[15px] text-ink">{telegramChatLabel(link)}</p>
                <p className="text-xs text-muted">{telegramLinkStatusLabel(link.status)}</p>
              </div>
              {link.status === "active" && (
                <button
                  type="button"
                  onClick={() => revokeLink.mutate(link.id)}
                  disabled={revokeLink.isPending && revokeLink.variables === link.id}
                  className="shrink-0 rounded-full px-3 py-1 text-sm text-muted transition-colors hover:bg-canvas hover:text-ink disabled:opacity-40"
                >
                  {revokeLink.isPending && revokeLink.variables === link.id ? "解绑中" : "解绑"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {revokeLink.error !== null && (
        <ErrorBar
          message={revokeLink.error.message}
          onClose={() => {
            revokeLink.reset();
          }}
        />
      )}
    </div>
  );
}
