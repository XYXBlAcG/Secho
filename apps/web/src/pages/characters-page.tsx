import { DeleteCharacterButton } from "../components/delete-character-button.tsx";
import type { CharacterDto, CharacterCardExportFormat } from "@secho/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { authClient } from "../lib/auth-client.ts";
import { readCharacterCardFile, toCharacterImportNavigationState } from "../lib/character-card.ts";
import { latestConversationByCharacter } from "../lib/conversations.ts";
import {
  useCharacters,
  useConversations,
  useCreateConversation,
  useDownloadCharacterCardTemplate,
  useExportCharacterCard,
  useImportCharacterCard,
} from "../lib/queries.ts";
import { CharacterPresets } from "../components/character-presets.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { CharacterForm } from "../components/character-form.tsx";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";

const CARD_EXPORT_FORMATS: readonly CharacterCardExportFormat[] = ["v2", "v3"];

export function CharactersPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const characters = useCharacters();
  const conversations = useConversations();
  const createConversation = useCreateConversation();
  const importCharacter = useImportCharacterCard();
  const exportCharacter = useExportCharacterCard();
  const downloadTemplate = useDownloadCharacterCardTemplate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const startChat = (characterId: string) => {
    createConversation.mutate(
      { characterId, mode: "companion" },
      {
        onSuccess: (conversation) => {
          void navigate(`/chat/${conversation.id}`);
        },
      },
    );
  };

  const signOut = async () => {
    await authClient.signOut();
    queryClient.clear();
    await navigate("/login", { replace: true });
  };

  const pickCardFile = () => {
    fileInputRef.current?.click();
  };

  const importCardFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setImportError(null);
    try {
      const input = await readCharacterCardFile(file);
      const result = await importCharacter.mutateAsync(input);
      await navigate(`/studio/${result.character.id}`, {
        state: toCharacterImportNavigationState(result),
      });
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "导入失败");
    }
  };

  if (isUnauthorizedError(characters.error)) return <Navigate to="/login" replace />;

  const userLabel = session.data?.user.name ?? session.data?.user.email ?? "";
  const startingCharacterId = createConversation.isPending
    ? createConversation.variables?.characterId
    : undefined;
  const latestConversations = latestConversationByCharacter(conversations.data ?? []);

  const renderCharacter = (character: CharacterDto) => {
    const exportingFormat =
      exportCharacter.isPending && exportCharacter.variables?.character.id === character.id
        ? exportCharacter.variables.format
        : null;
    const latestConversation = latestConversations.get(character.id);
    return (
      <li key={character.id} className="rounded-2xl bg-panel/70 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{character.name}</p>
            <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">
              {character.currentVersion.core.description}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-0.5">
            <button
              type="button"
              onClick={() => {
                if (latestConversation === undefined) startChat(character.id);
                else void navigate(`/chat/${latestConversation.id}`);
              }}
              disabled={createConversation.isPending}
              className="rounded-full bg-accent/10 px-3.5 py-1.5 text-sm text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
            >
              {startingCharacterId === character.id
                ? "创建中"
                : latestConversation === undefined
                  ? "开始聊天"
                  : "继续聊天"}
            </button>
            {latestConversation !== undefined && (
              <button
                type="button"
                onClick={() => startChat(character.id)}
                disabled={createConversation.isPending}
                className="px-1 text-xs text-muted transition-colors hover:text-ink disabled:opacity-40"
              >
                新对话
              </button>
            )}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-4 text-xs text-muted">
          <Link to={`/studio/${character.id}`} className="transition-colors hover:text-ink">
            编辑人设
          </Link>
          <Link to={`/memory/${character.id}`} className="transition-colors hover:text-ink">
            记忆
          </Link>
          <Link to={`/persona/${character.id}`} className="transition-colors hover:text-ink">
            关系
          </Link>
          <DeleteCharacterButton characterId={character.id} name={character.name} />
          {CARD_EXPORT_FORMATS.map((format) => (
            <button
              key={format}
              type="button"
              onClick={() => exportCharacter.mutate({ character, format })}
              disabled={exportCharacter.isPending}
              className="transition-colors hover:text-ink disabled:opacity-40"
            >
              {exportingFormat === format ? "导出中" : `导出 ${format.toUpperCase()}`}
            </button>
          ))}
        </div>
      </li>
    );
  };

  return (
    <main className="min-h-dvh pb-16">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.png,application/json,image/png"
        className="hidden"
        onChange={(event) => {
          void importCardFile(event);
        }}
      />

      <header className="sticky top-0 z-10 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3">
          <span className="text-xs font-semibold tracking-[0.3em] text-ink/70">SECHO</span>
          <div className="flex min-w-0 items-center gap-3 text-sm text-muted">
            <Link to="/conversations" className="shrink-0 transition-colors hover:text-ink">
              对话
            </Link>
            <Link to="/eval" className="shrink-0 transition-colors hover:text-ink">
              评测
            </Link>
            <Link to="/settings" className="shrink-0 transition-colors hover:text-ink">
              设置
            </Link>
            <span className="max-w-28 truncate">{userLabel}</span>
            <button
              type="button"
              onClick={() => {
                void signOut();
              }}
              className="shrink-0 transition-colors hover:text-ink"
            >
              退出
            </button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <section className="mx-auto w-full max-w-2xl px-4">
        <div className="flex items-center justify-between gap-2 py-4">
          <h1 className="text-lg font-semibold text-ink">角色</h1>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={pickCardFile}
              disabled={importCharacter.isPending}
              className="rounded-full px-3 py-1.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
            >
              {importCharacter.isPending ? "导入中" : "导入角色卡"}
            </button>
            {!creating && (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="rounded-full px-3 py-1.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink"
              >
                新建角色
              </button>
            )}
          </div>
        </div>

        <details className="pb-3">
          <summary className="w-fit cursor-pointer select-none text-xs text-muted/70 transition-colors hover:text-muted">
            导入格式
          </summary>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-3.5 text-xs leading-relaxed text-muted">
            <p>CCv2 / CCv3 JSON，或带 chara / ccv3 数据块的 PNG。字段映射见 docs/dev.md。</p>
            <button
              type="button"
              onClick={() => downloadTemplate.mutate("v3")}
              disabled={downloadTemplate.isPending}
              className="shrink-0 text-accent transition-colors hover:text-accent disabled:opacity-40"
            >
              {downloadTemplate.isPending ? "下载中" : "下载示例模板"}
            </button>
          </div>
        </details>

        {creating && (
          <div className="mb-3">
            <CharacterForm onDone={() => setCreating(false)} />
          </div>
        )}

        {downloadTemplate.error !== null && (
          <div className="mb-3">
            <ErrorBar
              message={downloadTemplate.error.message}
              onClose={() => {
                downloadTemplate.reset();
              }}
            />
          </div>
        )}

        {importError !== null && (
          <div className="mb-3">
            <ErrorBar
              message={importError}
              onClose={() => {
                setImportError(null);
              }}
            />
          </div>
        )}

        {createConversation.error !== null && (
          <div className="mb-3">
            <ErrorBar message={createConversation.error.message} />
          </div>
        )}

        {conversations.error !== null && (
          <div className="mb-3">
            <ErrorBar
              message={conversations.error.message}
              action="重试"
              onAction={() => {
                void conversations.refetch();
              }}
            />
          </div>
        )}

        {exportCharacter.error !== null && (
          <div className="mb-3">
            <ErrorBar
              message={exportCharacter.error.message}
              onClose={() => {
                exportCharacter.reset();
              }}
            />
          </div>
        )}

        {characters.isPending ? (
          <div className="flex justify-center py-24 text-muted">
            <LoadingDots />
          </div>
        ) : characters.error !== null ? (
          <ErrorBar
            message={characters.error.message}
            action="重试"
            onAction={() => {
              void characters.refetch();
            }}
          />
        ) : characters.data.length === 0 ? (
          !creating && (
            <div className="mt-10 flex flex-col items-center gap-4">
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="flex w-full flex-col items-center gap-3 rounded-2xl bg-panel/60 px-6 py-14 text-muted transition-colors hover:bg-panel hover:text-ink"
              >
                <span className="flex size-10 items-center justify-center rounded-full bg-accent/15 text-xl text-accent">
                  +
                </span>
                <span className="text-sm">创建第一个角色</span>
              </button>
              <button
                type="button"
                onClick={pickCardFile}
                disabled={importCharacter.isPending}
                className="text-sm text-muted transition-colors hover:text-ink disabled:opacity-40"
              >
                导入角色卡
              </button>
            </div>
          )
        ) : (
          <ul className="flex flex-col gap-2">{characters.data.map(renderCharacter)}</ul>
        )}

        <CharacterPresets />
      </section>
    </main>
  );
}
