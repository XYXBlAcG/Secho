import type { CharacterVisualProfileDto, MediaProviderConfigDto } from "@secho/contracts";
import { useState, type FormEvent } from "react";
import { activeMediaProvider } from "../lib/media-provider.ts";
import {
  useCharacterVisualProfile,
  useMediaProviders,
  useSaveCharacterVisualProfile,
} from "../lib/queries.ts";
import {
  buildUpdateVisualProfileInput,
  isVisualProfileFormDirty,
  visualProfileFormFromDto,
  type VisualProfileFormValues,
} from "../lib/visual-profile.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";
import { ReferenceImagePanel } from "./reference-image-panel.tsx";

const FIELD_CLASS_NAME =
  "w-full rounded-xl bg-panel/70 px-3 py-2 text-sm text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

const LABEL_CLASS_NAME = "px-1 text-[11px] text-muted";

export function CharacterVisualSection({ characterId }: { characterId: string }) {
  const profile = useCharacterVisualProfile(characterId);
  const providers = useMediaProviders();
  const error = profile.error ?? providers.error;

  return (
    <section aria-label="角色外观" className="mt-8">
      {profile.isPending || providers.isPending ? (
        <div className="flex justify-center py-6 text-muted">
          <LoadingDots />
        </div>
      ) : profile.data === undefined || providers.data === undefined ? (
        <ErrorBar
          message={error?.message ?? "加载角色外观失败"}
          action="重试"
          onAction={() => {
            void profile.refetch();
            void providers.refetch();
          }}
        />
      ) : (
        <VisualProfileEditor
          characterId={characterId}
          profile={profile.data}
          providers={providers.data}
        />
      )}
    </section>
  );
}

function VisualProfileEditor({
  characterId,
  profile,
  providers,
}: {
  characterId: string;
  profile: CharacterVisualProfileDto;
  providers: readonly MediaProviderConfigDto[];
}) {
  const save = useSaveCharacterVisualProfile(characterId);
  const [values, setValues] = useState<VisualProfileFormValues>(() =>
    visualProfileFormFromDto(profile),
  );
  const [error, setError] = useState<string | null>(null);
  const active = activeMediaProvider(providers);
  const dirty = isVisualProfileFormDirty(values, profile);
  const selectedMissing =
    values.providerId !== "" && !providers.some((provider) => provider.id === values.providerId);

  const update = (patch: Partial<VisualProfileFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setError(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const built = buildUpdateVisualProfileInput(values);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError(null);
    save.mutate(built.input, {
      onSuccess: (saved) => setValues(visualProfileFormFromDto(saved)),
    });
  };

  const reset = () => {
    setValues(visualProfileFormFromDto(profile));
    setError(null);
    save.reset();
  };

  return (
    <form onSubmit={submit} className="flex flex-col">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">角色外观</p>
        <div className="flex items-center gap-3">
          {dirty && (
            <button
              type="button"
              onClick={reset}
              disabled={save.isPending}
              className="text-xs text-muted transition-colors hover:text-ink disabled:opacity-40"
            >
              重置
            </button>
          )}
          <button
            type="submit"
            disabled={!dirty || save.isPending}
            className="rounded-full bg-accent px-3.5 py-1.5 text-xs font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-30"
          >
            {save.isPending ? "保存中" : "保存"}
          </button>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 md:col-span-2">
          <span className={LABEL_CLASS_NAME}>外观 Prompt</span>
          <textarea
            aria-label="外观 Prompt"
            value={values.appearancePrompt}
            onChange={(event) => update({ appearancePrompt: event.target.value })}
            placeholder="银发红瞳，黑色水手服"
            rows={3}
            className={`${FIELD_CLASS_NAME} resize-y leading-relaxed`}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS_NAME}>风格</span>
          <input
            aria-label="风格"
            value={values.style}
            onChange={(event) => update({ style: event.target.value })}
            placeholder="动画质感"
            autoComplete="off"
            className={FIELD_CLASS_NAME}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={LABEL_CLASS_NAME}>种子</span>
          <input
            aria-label="种子"
            value={values.seedLock}
            onChange={(event) => update({ seedLock: event.target.value })}
            placeholder="留空随机"
            inputMode="numeric"
            autoComplete="off"
            className={FIELD_CLASS_NAME}
          />
        </label>
        <label className="flex flex-col gap-1 md:col-span-2">
          <span className={LABEL_CLASS_NAME}>负向 Prompt</span>
          <textarea
            aria-label="负向 Prompt"
            value={values.negativePrompt}
            onChange={(event) => update({ negativePrompt: event.target.value })}
            placeholder="低清晰度，多余手指"
            rows={2}
            className={`${FIELD_CLASS_NAME} resize-y leading-relaxed`}
          />
        </label>
        <label className="flex flex-col gap-1 md:col-span-2">
          <span className={LABEL_CLASS_NAME}>Provider</span>
          <select
            aria-label="Provider"
            value={values.providerId}
            onChange={(event) => update({ providerId: event.target.value })}
            className={FIELD_CLASS_NAME}
          >
            <option value="" className="bg-panel">
              {active === null ? "使用激活配置（未配置）" : `使用激活配置（${active.name}）`}
            </option>
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id} className="bg-panel">
                {provider.isActive ? `${provider.name}（激活）` : provider.name}
              </option>
            ))}
            {selectedMissing && (
              <option value={values.providerId} className="bg-panel">
                已绑定的配置（不存在）
              </option>
            )}
          </select>
        </label>
      </div>

      {error !== null && (
        <p role="alert" className="mt-2 px-1 text-xs text-danger">
          {error}
        </p>
      )}
      {save.error !== null && (
        <div className="mt-2">
          <ErrorBar message={save.error.message} onClose={() => save.reset()} />
        </div>
      )}

      <ReferenceImagePanel characterId={characterId} />
    </form>
  );
}
