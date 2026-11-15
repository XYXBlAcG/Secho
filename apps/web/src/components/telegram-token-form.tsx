import type { TelegramSettingsDto } from "@secho/contracts";
import { useEffect, useState, type FormEvent } from "react";
import {
  TELEGRAM_TOKEN_PLACEHOLDER,
  telegramTokenLabel,
  validateTelegramBotToken,
} from "../lib/telegram.ts";
import { useClearTelegramSettings, useSaveTelegramSettings } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";

const FIELD_CLASS_NAME =
  "w-full rounded-xl bg-panel px-4 py-3 text-[15px] text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

interface TelegramTokenFormProps {
  settings: TelegramSettingsDto;
}

export function TelegramTokenForm({ settings }: TelegramTokenFormProps) {
  const saveSettings = useSaveTelegramSettings();
  const clearSettings = useClearTelegramSettings();
  const [editing, setEditing] = useState(!settings.hasToken);
  const [token, setToken] = useState("");
  const [validation, setValidation] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const pending = saveSettings.isPending || clearSettings.isPending;

  useEffect(() => {
    setEditing(!settings.hasToken);
    setToken("");
    setValidation(null);
    setConfirmingClear(false);
  }, [settings.hasToken, settings.updatedAt]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const message = validateTelegramBotToken(token);
    if (message !== null) {
      setValidation(message);
      return;
    }
    setValidation(null);
    saveSettings.mutate({ botToken: token.trim() });
  };

  const clearToken = async () => {
    try {
      await clearSettings.mutateAsync();
    } catch {
      setConfirmingClear(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-xs text-muted">Bot Token</p>

      {settings.hasToken && !editing && (
        <div className="flex min-h-5 items-center justify-between gap-3 px-1">
          <p className="text-[15px] text-ink">{telegramTokenLabel(settings.tokenHint)}</p>
          {confirmingClear ? (
            <span className="flex shrink-0 items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  void clearToken();
                }}
                disabled={clearSettings.isPending}
                className="text-danger transition-opacity hover:opacity-80 disabled:opacity-40"
              >
                {clearSettings.isPending ? "清除中" : "确认清除"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingClear(false)}
                className="text-muted transition-colors hover:text-ink"
              >
                取消
              </button>
            </span>
          ) : (
            <span className="flex shrink-0 items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  setEditing(true);
                  setToken("");
                  setValidation(null);
                  saveSettings.reset();
                }}
                disabled={pending}
                className="text-muted transition-colors hover:text-ink disabled:opacity-40"
              >
                更换
              </button>
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                disabled={pending}
                className="text-muted transition-colors hover:text-ink disabled:opacity-40"
              >
                清除
              </button>
            </span>
          )}
        </div>
      )}

      {editing && (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <input
            aria-label="Bot Token"
            type="password"
            value={token}
            onChange={(event) => {
              setToken(event.target.value);
              setValidation(null);
              saveSettings.reset();
            }}
            placeholder={TELEGRAM_TOKEN_PLACEHOLDER}
            autoComplete="off"
            spellCheck={false}
            className={FIELD_CLASS_NAME}
          />
          {validation !== null && (
            <p role="alert" className="px-1 text-sm text-danger">
              {validation}
            </p>
          )}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={pending}
              className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {saveSettings.isPending ? "保存中" : "保存"}
            </button>
            {settings.hasToken && (
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setToken("");
                  setValidation(null);
                  saveSettings.reset();
                }}
                disabled={pending}
                className="rounded-xl px-4 py-2.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
              >
                取消
              </button>
            )}
          </div>
        </form>
      )}

      {saveSettings.error !== null && (
        <ErrorBar
          message={saveSettings.error.message}
          onClose={() => {
            saveSettings.reset();
          }}
        />
      )}
      {clearSettings.error !== null && (
        <ErrorBar
          message={clearSettings.error.message}
          onClose={() => {
            clearSettings.reset();
          }}
        />
      )}

      <p className="px-1 text-xs leading-relaxed text-muted">
        在 @BotFather 创建 Bot，把 Token 粘贴到这里。Token 由你保管，我们只显示末四位。
      </p>
    </div>
  );
}
