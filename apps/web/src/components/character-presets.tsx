import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { CharacterPresetDto } from "@secho/contracts";
import { summarizePresetTags } from "../lib/presets.ts";
import {
  useCharacterPresets,
  useCreateConversation,
  useInstantiateCharacterPreset,
} from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";

export function CharacterPresets() {
  const navigate = useNavigate();
  const presets = useCharacterPresets();
  const instantiate = useInstantiateCharacterPreset();
  const createConversation = useCreateConversation();
  const [addedCharacterIds, setAddedCharacterIds] = useState<Record<string, string>>({});

  if (presets.isPending) {
    return (
      <section aria-label="内置角色" className="mt-8">
        <p className="text-xs text-muted">内置角色</p>
        <div className="flex justify-center py-6 text-muted">
          <LoadingDots />
        </div>
      </section>
    );
  }

  if (presets.error !== null) {
    return (
      <section aria-label="内置角色" className="mt-8">
        <p className="text-xs text-muted">内置角色</p>
        <div className="mt-2">
          <ErrorBar
            message={presets.error.message}
            action="重试"
            onAction={() => {
              void presets.refetch();
            }}
          />
        </div>
      </section>
    );
  }

  if (presets.data.length === 0) return null;

  const addPreset = (preset: CharacterPresetDto) => {
    instantiate.mutate(preset.id, {
      onSuccess: (character) => {
        setAddedCharacterIds((current) => ({ ...current, [preset.id]: character.id }));
      },
    });
  };

  const startChat = (characterId: string) => {
    createConversation.mutate(
      { characterId, mode: "companion" },
      { onSuccess: (conversation) => void navigate(`/chat/${conversation.id}`) },
    );
  };

  return (
    <section aria-label="内置角色" className="mt-8">
      <p className="text-xs text-muted">内置角色</p>

      {instantiate.error !== null && (
        <div className="mt-2">
          <ErrorBar
            message={instantiate.error.message}
            onClose={() => {
              instantiate.reset();
            }}
          />
        </div>
      )}

      {createConversation.error !== null && (
        <div className="mt-2">
          <ErrorBar message={createConversation.error.message} />
        </div>
      )}

      <ul className="mt-2 flex flex-col gap-2">
        {presets.data.map((preset) => {
          const addedCharacterId = addedCharacterIds[preset.id];
          const adding = instantiate.isPending && instantiate.variables === preset.id;
          const tags = summarizePresetTags(preset.tags);
          return (
            <li key={preset.id} className="rounded-2xl bg-panel/70 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink">
                    {preset.name}
                    {preset.nickname !== null && (
                      <span className="ml-2 text-xs font-normal text-muted">{preset.nickname}</span>
                    )}
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">
                    {preset.description}
                  </p>
                  {tags.visible.length > 0 && (
                    <ul className="mt-2 flex flex-wrap items-center gap-1.5">
                      {tags.visible.map((tag) => (
                        <li
                          key={tag}
                          className="rounded-full bg-canvas/70 px-2 py-0.5 text-[11px] text-muted"
                        >
                          {tag}
                        </li>
                      ))}
                      {tags.hiddenCount > 0 && (
                        <li className="text-[11px] text-muted/70">+{tags.hiddenCount}</li>
                      )}
                    </ul>
                  )}
                </div>
                {addedCharacterId === undefined ? (
                  <button
                    type="button"
                    onClick={() => addPreset(preset)}
                    disabled={instantiate.isPending}
                    className="shrink-0 rounded-full bg-accent/10 px-3.5 py-1.5 text-sm text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
                  >
                    {adding ? "添加中" : "添加到我的角色"}
                  </button>
                ) : (
                  <span className="shrink-0 rounded-full bg-accent/10 px-3 py-1 text-xs text-accent">
                    已添加
                  </span>
                )}
              </div>

              {addedCharacterId !== undefined && (
                <div className="mt-2.5 flex items-center gap-3 text-xs text-muted">
                  <Link
                    to={`/studio/${addedCharacterId}`}
                    className="transition-colors hover:text-ink"
                  >
                    调整人设
                  </Link>
                  <button
                    type="button"
                    onClick={() => startChat(addedCharacterId)}
                    disabled={createConversation.isPending}
                    className="transition-colors hover:text-ink disabled:opacity-40"
                  >
                    开始聊天
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
