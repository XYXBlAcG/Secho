import type { LlmProviderOption, LlmSettingsDto, LlmSettingsTestResult } from "@secho/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { fetchLlmSettings } from "../lib/api.ts";
import {
  baseUrlPlaceholder,
  formValuesFromSettings,
  LLM_PROVIDER_LABELS,
  LLM_PROVIDER_OPTIONS,
  llmSettingsSourceLabel,
  MODEL_PLACEHOLDER,
  OPENCODE_GO_BASE_URL,
  OPENCODE_GO_MODEL,
  toSaveLlmSettingsInput,
  validateLlmSettingsForm,
  type LlmSettingsFormPatch,
  type LlmSettingsFormValues,
} from "../lib/llm-settings.ts";
import {
  queryKeys,
  useClearLlmSettings,
  useSaveLlmSettings,
  useTestLlmSettings,
} from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";

const FIELD_CLASS_NAME =
  "w-full rounded-xl bg-panel px-4 py-3 text-[15px] text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

const LABEL_CLASS_NAME = "px-1 text-xs text-muted";

interface LlmSettingsFormProps {
  settings: LlmSettingsDto;
}

export function LlmSettingsForm({ settings }: LlmSettingsFormProps) {
  const queryClient = useQueryClient();
  const saveSettings = useSaveLlmSettings();
  const testSettings = useTestLlmSettings();
  const clearSettings = useClearLlmSettings();
  const [values, setValues] = useState<LlmSettingsFormValues>(() =>
    formValuesFromSettings(settings),
  );
  const [validation, setValidation] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<LlmSettingsTestResult | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);

  const provider = values.provider;
  const requiresConnection = provider !== "fake";
  const pending = saveSettings.isPending || testSettings.isPending || clearSettings.isPending;
  const savedKeyReusable =
    settings.source === "user" && settings.hasApiKey && settings.provider === provider;
  const apiKeyPlaceholder = savedKeyReusable
    ? "留空则不修改"
    : provider === "ollama"
      ? "可选"
      : "填写 API Key";

  const update = (patch: LlmSettingsFormPatch) => {
    setValues((current) => ({ ...current, ...patch }));
    setValidation(null);
    setTestResult(null);
    saveSettings.reset();
    testSettings.reset();
    clearSettings.reset();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const message = validateLlmSettingsForm(values);
    if (message !== null) {
      setValidation(message);
      return;
    }
    setValidation(null);
    saveSettings.mutate(toSaveLlmSettingsInput(values), {
      onSuccess: (saved) => {
        setValues(formValuesFromSettings(saved));
        setTestResult(null);
        setConfirmingClear(false);
      },
    });
  };

  const runTest = () => {
    const message = validateLlmSettingsForm(values);
    if (message !== null) {
      setValidation(message);
      return;
    }
    setValidation(null);
    testSettings.mutate(toSaveLlmSettingsInput(values), {
      onSuccess: (result) => setTestResult(result),
    });
  };

  const restoreDefault = async () => {
    try {
      await clearSettings.mutateAsync();
      const restored = await queryClient.fetchQuery({
        queryKey: queryKeys.llmSettings,
        queryFn: fetchLlmSettings,
      });
      setValues(formValuesFromSettings(restored));
      setTestResult(null);
      setConfirmingClear(false);
    } catch {
      setConfirmingClear(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        submit(event);
      }}
      className="flex flex-col gap-3"
    >
      <div className="flex min-h-5 items-center justify-between gap-3 px-1">
        <p className="text-xs text-muted">{llmSettingsSourceLabel(settings)}</p>
        {settings.source === "user" &&
          (confirmingClear ? (
            <span className="flex shrink-0 items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  void restoreDefault();
                }}
                disabled={clearSettings.isPending}
                className="text-danger transition-opacity hover:opacity-80 disabled:opacity-40"
              >
                {clearSettings.isPending ? "恢复中" : "确认恢复"}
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
            <button
              type="button"
              onClick={() => setConfirmingClear(true)}
              disabled={pending}
              className="shrink-0 text-xs text-muted transition-colors hover:text-ink disabled:opacity-40"
            >
              恢复默认
            </button>
          ))}
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLASS_NAME}>Provider</span>
        <select
          aria-label="Provider"
          value={provider}
          onChange={(event) => {
            const nextProvider = event.target.value as LlmProviderOption;
            update({
              provider: nextProvider,
              apiKey: "",
              ...(nextProvider === "opencode-go"
                ? {
                    baseUrl: OPENCODE_GO_BASE_URL,
                    model: values.model.trim().length > 0 ? values.model : OPENCODE_GO_MODEL,
                  }
                : {}),
            });
          }}
          className={FIELD_CLASS_NAME}
        >
          {LLM_PROVIDER_OPTIONS.map((option) => (
            <option key={option} value={option} className="bg-panel">
              {LLM_PROVIDER_LABELS[option]}
            </option>
          ))}
        </select>
      </label>

      {requiresConnection && (
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_CLASS_NAME}>Base URL</span>
          <input
            aria-label="Base URL"
            value={values.baseUrl}
            onChange={(event) => update({ baseUrl: event.target.value })}
            placeholder={baseUrlPlaceholder(provider)}
            autoComplete="off"
            spellCheck={false}
            className={FIELD_CLASS_NAME}
          />
        </label>
      )}

      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLASS_NAME}>模型</span>
        <input
          aria-label="模型"
          value={values.model}
          onChange={(event) => update({ model: event.target.value })}
          placeholder={MODEL_PLACEHOLDER}
          autoComplete="off"
          spellCheck={false}
          className={FIELD_CLASS_NAME}
        />
      </label>

      {requiresConnection && (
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
            className={FIELD_CLASS_NAME}
          />
        </label>
      )}

      {validation !== null && (
        <p role="alert" className="px-1 text-sm text-danger">
          {validation}
        </p>
      )}
      {saveSettings.error !== null && (
        <ErrorBar
          message={saveSettings.error.message}
          onClose={() => {
            saveSettings.reset();
          }}
        />
      )}
      {testSettings.error !== null && (
        <ErrorBar
          message={testSettings.error.message}
          onClose={() => {
            testSettings.reset();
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

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {saveSettings.isPending ? "保存中" : "保存"}
        </button>
        <button
          type="button"
          onClick={runTest}
          disabled={pending}
          className="rounded-xl px-4 py-2.5 text-sm text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
        >
          {testSettings.isPending ? "测试中" : "测试连接"}
        </button>
      </div>

      {testResult !== null &&
        (testResult.ok ? (
          <div className="flex flex-col gap-1 px-1">
            <p className="text-sm text-ink">
              连接成功
              {testResult.latencyMs !== null && (
                <span className="ml-2 text-xs tabular-nums text-muted">
                  {testResult.latencyMs}ms
                </span>
              )}
            </p>
            {testResult.message !== null && (
              <p className="break-words text-xs leading-relaxed text-muted">{testResult.message}</p>
            )}
          </div>
        ) : (
          <ErrorBar
            message={testResult.message ?? "连接失败，请检查配置"}
            onClose={() => setTestResult(null)}
          />
        ))}
    </form>
  );
}
