import type { MemoryDto, UpdateMemoryInput } from "@secho/contracts";
import { useEffect, useRef, useState } from "react";
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_IMPORTANCE_MAX,
  MEMORY_IMPORTANCE_MIN,
  isSensitiveMemory,
  parseMemoryEditInput,
} from "../lib/memory.ts";

const IMPORTANCE_DOTS = Array.from({ length: MEMORY_IMPORTANCE_MAX }, (_, index) => index + 1);

interface MemoryItemProps {
  memory: MemoryDto;
  saving: boolean;
  deleting: boolean;
  onSave: (input: UpdateMemoryInput) => Promise<void>;
  onDelete: () => Promise<void>;
}

export function MemoryItem({ memory, saving, deleting, onSave, onDelete }: MemoryItemProps) {
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(memory.content);
  const [importance, setImportance] = useState(memory.importance);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (editing) textareaRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    setContent(memory.content);
    setImportance(memory.importance);
  }, [memory.content, memory.importance]);

  const startEditing = () => {
    setContent(memory.content);
    setImportance(memory.importance);
    setError(null);
    setConfirmingDelete(false);
    setEditing(true);
  };

  const cancelEditing = () => {
    setEditing(false);
    setError(null);
  };

  const save = async () => {
    const parsed = parseMemoryEditInput({ content, importance });
    if (parsed.input === null) {
      setError(parsed.error);
      return;
    }
    setError(null);
    try {
      await onSave(parsed.input);
      setEditing(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    }
  };

  const remove = async () => {
    setError(null);
    try {
      await onDelete();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "删除失败");
    }
  };

  const share = async () => {
    setError(null);
    try {
      await onSave({ realm: "shared" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "共享失败");
    }
  };

  if (editing) {
    return (
      <li className="flex flex-col gap-2 px-3 py-2.5">
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          maxLength={MEMORY_CONTENT_MAX_LENGTH}
          rows={3}
          aria-label="记忆内容"
          className="w-full resize-none rounded-xl bg-panel px-3 py-2 text-sm leading-relaxed text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        <div className="flex items-center gap-3">
          <span className="shrink-0 text-[11px] text-muted">重要性</span>
          <input
            type="range"
            min={MEMORY_IMPORTANCE_MIN}
            max={MEMORY_IMPORTANCE_MAX}
            step={1}
            value={importance}
            onChange={(event) => setImportance(Number(event.target.value))}
            aria-label="重要性"
            className="h-1 min-w-0 flex-1 cursor-pointer accent-accent"
          />
          <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted">
            {importance}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs">
          {error !== null && (
            <span role="alert" className="min-w-0 flex-1 break-words text-danger">
              {error}
            </span>
          )}
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="ml-auto shrink-0 rounded-full bg-accent/10 px-3 py-1 text-xs text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
          >
            {saving ? "保存中" : "保存"}
          </button>
          <button
            type="button"
            onClick={cancelEditing}
            disabled={saving}
            className="shrink-0 rounded-full px-2.5 py-1 text-xs text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
          >
            取消
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className="rounded-xl px-3 py-2.5 transition-colors hover:bg-panel/40">
      <button
        type="button"
        onClick={startEditing}
        className="block w-full whitespace-pre-wrap break-words text-left text-sm leading-relaxed text-ink/90"
      >
        {memory.content}
      </button>
      <div className="mt-1.5 flex items-center gap-3">
        <span
          role="img"
          aria-label={`重要性 ${memory.importance}`}
          className="flex shrink-0 items-center gap-0.5"
        >
          {IMPORTANCE_DOTS.map((dot) => (
            <span
              key={dot}
              className={`size-1.5 rounded-full ${
                dot <= memory.importance ? "bg-accent/60" : "bg-ink/10"
              }`}
            />
          ))}
        </span>
        <span className="shrink-0 text-[11px] text-muted/70">
          {memory.realm === "shared" ? "两种模式共享" : memory.realm === "work" ? "助手" : "沉浸"}
        </span>
        {isSensitiveMemory(memory.sensitivity) && (
          <span
            className={`shrink-0 text-[11px] ${
              memory.sensitivity === "secret" ? "text-danger/70" : "text-accent"
            }`}
          >
            {memory.sensitivity === "secret" ? "私密" : "敏感"}
          </span>
        )}
        {error !== null && (
          <span role="alert" className="min-w-0 flex-1 truncate text-[11px] text-danger">
            {error}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2 text-[11px]">
          {confirmingDelete ? (
            <>
              <button
                type="button"
                onClick={() => void remove()}
                disabled={deleting}
                className="text-danger/80 transition-colors hover:text-danger disabled:opacity-40"
              >
                {deleting ? "删除中" : "确认删除"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
                className="text-muted transition-colors hover:text-ink disabled:opacity-40"
              >
                取消
              </button>
            </>
          ) : (
            <>
              {memory.realm !== "shared" && (
                <button
                  type="button"
                  onClick={() => void share()}
                  disabled={saving}
                  className="text-muted/70 transition-colors hover:text-accent disabled:opacity-40"
                >
                  共享到两种模式
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setConfirmingDelete(true);
                }}
                className="text-muted/60 transition-colors hover:text-danger"
              >
                删除
              </button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}
