import type { ComfyMapping, MediaProviderConfigDto } from "@secho/contracts";
import { useState, type FormEvent } from "react";
import {
  COMFY_MAPPING_FIELD_LABELS,
  COMFY_MAPPING_FIELD_ORDER,
  COMFYUI_BASE_URL_PLACEHOLDER,
  EMPTY_MEDIA_PROVIDER_FORM,
  WORKFLOW_PLACEHOLDER,
  mediaProviderFormFromConfig,
  type MediaProviderFormValues,
} from "../lib/media-provider.ts";
import { ErrorBar } from "./error-bar.tsx";

const FIELD_CLASS_NAME =
  "w-full rounded-xl bg-panel px-4 py-3 text-[15px] text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

const MAPPING_INPUT_CLASS_NAME =
  "w-full rounded-xl bg-panel px-3 py-2 text-sm text-ink placeholder:text-muted/50 focus:outline-none focus:ring-2 focus:ring-accent/30";

const LABEL_CLASS_NAME = "px-1 text-xs text-muted";

interface MediaProviderFormProps {
  config: MediaProviderConfigDto | null;
  saving: boolean;
  serverError: string | null;
  onSubmit: (values: MediaProviderFormValues) => string | null;
  onCancel: () => void;
}

export function MediaProviderForm({
  config,
  saving,
  serverError,
  onSubmit,
  onCancel,
}: MediaProviderFormProps) {
  const [values, setValues] = useState<MediaProviderFormValues>(() =>
    config === null ? EMPTY_MEDIA_PROVIDER_FORM : mediaProviderFormFromConfig(config),
  );
  const [error, setError] = useState<string | null>(null);

  const update = (patch: Partial<MediaProviderFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setError(null);
  };

  const updateMapping = (field: keyof ComfyMapping, value: string) => {
    setValues((current) => ({
      ...current,
      mapping: { ...current.mapping, [field]: value },
    }));
    setError(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(onSubmit(values));
  };

  const apiKeyPlaceholder =
    config !== null && config.hasApiKey ? "已保存，留空则不修改" : "ComfyUI 未配置鉴权时留空";

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-2xl bg-panel/70 p-3.5"
      aria-label={config === null ? "新建媒体配置" : "编辑媒体配置"}
    >
      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLASS_NAME}>配置名称</span>
        <input
          aria-label="配置名称"
          value={values.name}
          onChange={(event) => update({ name: event.target.value })}
          placeholder="家用 ComfyUI"
          autoComplete="off"
          className={FIELD_CLASS_NAME}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLASS_NAME}>Base URL</span>
        <input
          aria-label="Base URL"
          value={values.baseUrl}
          onChange={(event) => update({ baseUrl: event.target.value })}
          placeholder={COMFYUI_BASE_URL_PLACEHOLDER}
          autoComplete="off"
          spellCheck={false}
          className={FIELD_CLASS_NAME}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLASS_NAME}>API Key</span>
        <input
          aria-label="API Key"
          type="password"
          value={values.apiKey}
          onChange={(event) => update({ apiKey: event.target.value })}
          placeholder={apiKeyPlaceholder}
          autoComplete="off"
          spellCheck={false}
          disabled={values.clearApiKey}
          className={FIELD_CLASS_NAME}
        />
      </label>

      {config !== null && config.hasApiKey && (
        <label className="flex items-center gap-2 px-1 text-xs text-muted">
          <input
            type="checkbox"
            checked={values.clearApiKey}
            onChange={(event) => update({ clearApiKey: event.target.checked, apiKey: "" })}
          />
          清除已保存的密钥
        </label>
      )}

      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLASS_NAME}>工作流 JSON</span>
        <textarea
          aria-label="工作流 JSON"
          value={values.workflowJson}
          onChange={(event) => update({ workflowJson: event.target.value })}
          placeholder={WORKFLOW_PLACEHOLDER}
          rows={6}
          spellCheck={false}
          className="w-full resize-y rounded-xl bg-panel px-4 py-3 font-mono text-xs leading-relaxed text-ink placeholder:text-muted/50 focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
      </label>

      <div className="flex flex-col gap-2">
        <span className={LABEL_CLASS_NAME}>节点映射</span>
        <div className="grid grid-cols-2 gap-2">
          {COMFY_MAPPING_FIELD_ORDER.map((field) => (
            <label key={field} className="flex min-w-0 flex-col gap-1">
              <span className="px-1 text-[11px] text-muted">
                {COMFY_MAPPING_FIELD_LABELS[field]}
              </span>
              <input
                aria-label={COMFY_MAPPING_FIELD_LABELS[field]}
                value={values.mapping[field]}
                onChange={(event) => updateMapping(field, event.target.value)}
                placeholder={field.endsWith("Input") ? "输入名" : "节点 ID"}
                autoComplete="off"
                spellCheck={false}
                className={MAPPING_INPUT_CLASS_NAME}
              />
            </label>
          ))}
        </div>
      </div>

      {error !== null && (
        <p role="alert" className="px-1 text-sm text-danger">
          {error}
        </p>
      )}
      {serverError !== null && <ErrorBar message={serverError} />}

      <div className="flex items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={saving}
          className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {saving ? "保存中" : "保存"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="rounded-xl px-4 py-2.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
        >
          取消
        </button>
      </div>
    </form>
  );
}
