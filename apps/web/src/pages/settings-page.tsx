import { Link, Navigate } from "react-router";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";
import { LlmSettingsForm } from "../components/llm-settings-form.tsx";
import { MediaProviderSection } from "../components/media-provider-section.tsx";
import { SearchSettingsSection } from "../components/search-settings-section.tsx";
import { TelegramSettingsSection } from "../components/telegram-settings-section.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { useLlmSettings } from "../lib/queries.ts";

export function SettingsPage() {
  const settings = useLlmSettings();

  if (isUnauthorizedError(settings.error)) return <Navigate to="/login" replace />;

  return (
    <main className="min-h-dvh pb-16">
      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-xl items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.6rem)] pb-2.5">
          <Link
            to="/"
            aria-label="返回角色"
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            ←
          </Link>
          <p className="text-sm font-medium text-ink">设置</p>
          <div className="ml-auto">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <section className="mx-auto w-full max-w-xl px-4 pt-4">
        {settings.isPending ? (
          <div className="flex justify-center py-24 text-muted">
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
          <section aria-label="模型" className="flex flex-col gap-3">
            <h2 className="px-1 text-sm font-medium text-ink">模型</h2>
            <LlmSettingsForm settings={settings.data} />
          </section>
        )}
        <MediaProviderSection />
        <SearchSettingsSection />
        <TelegramSettingsSection />
      </section>
    </main>
  );
}
