import { Navigate } from "react-router";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { useTelegramLinks, useTelegramSettings } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";
import { TelegramBindPanel } from "./telegram-bind-panel.tsx";
import { TelegramLinkList } from "./telegram-link-list.tsx";
import { TelegramTokenForm } from "./telegram-token-form.tsx";

export function TelegramSettingsSection() {
  const settings = useTelegramSettings();
  const links = useTelegramLinks();

  if (isUnauthorizedError(settings.error) || isUnauthorizedError(links.error)) {
    return <Navigate to="/login" replace />;
  }

  return (
    <section aria-label="Telegram" className="mt-10 flex flex-col gap-4">
      <h2 className="px-1 text-sm font-medium text-ink">Telegram</h2>

      {settings.isPending ? (
        <div className="flex justify-center py-8 text-muted">
          <LoadingDots />
        </div>
      ) : settings.error !== null ? (
        <ErrorBar
          message={settings.error.message}
          action="重试"
          onAction={() => {
            void settings.refetch();
          }}
        />
      ) : (
        <>
          <TelegramTokenForm settings={settings.data} />
          <TelegramBindPanel
            hasToken={settings.data.hasToken}
            tokenUpdatedAt={settings.data.updatedAt}
          />
        </>
      )}

      {links.isPending ? null : links.error !== null ? (
        <ErrorBar
          message={links.error.message}
          action="重试"
          onAction={() => {
            void links.refetch();
          }}
        />
      ) : (
        <TelegramLinkList links={links.data} />
      )}
    </section>
  );
}
