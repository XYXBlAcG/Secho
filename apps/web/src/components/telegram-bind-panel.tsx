import type { TelegramBindCodeDto } from "@secho/contracts";
import { useEffect, useState } from "react";
import { formatBindCodeCountdown, isBindCodeExpired } from "../lib/telegram.ts";
import { useCreateTelegramBindCode } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";

interface TelegramBindPanelProps {
  hasToken: boolean;
  tokenUpdatedAt: string | null;
}

export function TelegramBindPanel({ hasToken, tokenUpdatedAt }: TelegramBindPanelProps) {
  const createBindCode = useCreateTelegramBindCode();
  const [bindCode, setBindCode] = useState<TelegramBindCodeDto | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  useEffect(() => {
    setBindCode(null);
    setCopied(false);
    setCopyFailed(false);
    createBindCode.reset();
  }, [tokenUpdatedAt]);

  const expired = bindCode !== null && isBindCodeExpired(bindCode.expiresAt, now);

  useEffect(() => {
    if (bindCode === null || expired) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [bindCode, expired]);

  const generate = () => {
    createBindCode.mutate(undefined, {
      onSuccess: (created) => {
        setBindCode(created);
        setNow(Date.now());
        setCopied(false);
        setCopyFailed(false);
      },
    });
  };

  const copy = async () => {
    if (bindCode === null) return;
    try {
      await navigator.clipboard.writeText(bindCode.code);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-5 items-center justify-between gap-3 px-1">
        <p className="text-xs text-muted">绑定</p>
        {hasToken && (bindCode === null || expired) && (
          <button
            type="button"
            onClick={generate}
            disabled={createBindCode.isPending}
            className="shrink-0 rounded-xl px-3 py-1.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
          >
            {createBindCode.isPending ? "生成中" : expired ? "重新生成" : "生成绑定码"}
          </button>
        )}
        {!hasToken && (
          <button
            type="button"
            disabled
            className="shrink-0 rounded-xl px-3 py-1.5 text-sm text-muted opacity-40"
          >
            生成绑定码
          </button>
        )}
      </div>

      {hasToken ? (
        <p className="px-1 text-xs text-muted">在 Telegram 里对机器人发送 /start 绑定码</p>
      ) : (
        <p className="px-1 text-xs text-muted">先保存 Bot Token 才能绑定</p>
      )}

      {bindCode !== null && hasToken && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-panel px-4 py-3">
          <div className="flex flex-col gap-0.5">
            <p
              className={`text-xl font-semibold tracking-[0.24em] tabular-nums ${
                expired ? "text-muted" : "text-ink"
              }`}
            >
              {bindCode.code}
            </p>
            <p className="text-xs tabular-nums text-muted">
              {formatBindCodeCountdown(bindCode.expiresAt, now)}
            </p>
          </div>
          {!expired && (
            <button
              type="button"
              onClick={() => {
                void copy();
              }}
              className="shrink-0 rounded-full px-3 py-1.5 text-sm text-muted transition-colors hover:bg-canvas hover:text-ink"
            >
              {copied ? "已复制" : "复制"}
            </button>
          )}
        </div>
      )}

      {copyFailed && (
        <p role="alert" className="px-1 text-xs text-danger">
          复制失败，请手动复制
        </p>
      )}
      {createBindCode.error !== null && (
        <ErrorBar
          message={createBindCode.error.message}
          onClose={() => {
            createBindCode.reset();
          }}
        />
      )}
    </div>
  );
}
