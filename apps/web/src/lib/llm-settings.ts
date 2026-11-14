import type { LlmProviderOption, LlmSettingsDto, SaveLlmSettingsInput } from "@secho/contracts";

export interface LlmSettingsFormValues {
  provider: LlmProviderOption;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export type LlmSettingsFormPatch = Partial<LlmSettingsFormValues>;

export const LLM_PROVIDER_OPTIONS: readonly LlmProviderOption[] = [
  "openai-compatible",
  "ollama",
  "fake",
];

export const LLM_PROVIDER_LABELS: Record<LlmProviderOption, string> = {
  "openai-compatible": "OpenAI 兼容",
  ollama: "Ollama",
  fake: "fake（演示）",
};

export const MODEL_PLACEHOLDER = "deepseek-chat";

export function baseUrlPlaceholder(provider: LlmProviderOption): string {
  return provider === "ollama" ? "http://127.0.0.1:11434/v1" : "https://api.deepseek.com/v1";
}

export function formValuesFromSettings(settings: LlmSettingsDto): LlmSettingsFormValues {
  return {
    provider: settings.provider,
    baseUrl: settings.baseUrl ?? "",
    model: settings.model,
    apiKey: "",
  };
}

function isLocalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

export function validateLlmSettingsForm(values: LlmSettingsFormValues): string | null {
  if (values.model.trim().length === 0) return "填写模型名称";
  if (values.provider === "fake") return null;
  const baseUrl = values.baseUrl.trim();
  if (baseUrl.length === 0) {
    return values.provider === "openai-compatible" ? "填写 Base URL" : null;
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return "Base URL 不是合法地址";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Base URL 只支持 http/https";
  if (url.protocol === "https:" || isLocalHostname(url.hostname)) return null;
  return "远程地址必须使用 HTTPS";
}

export function toSaveLlmSettingsInput(values: LlmSettingsFormValues): SaveLlmSettingsInput {
  const baseUrl = values.provider === "fake" ? "" : values.baseUrl.trim();
  const apiKey = values.provider === "fake" ? "" : values.apiKey.trim();
  return {
    provider: values.provider,
    model: values.model.trim(),
    ...(baseUrl.length > 0 ? { baseUrl } : {}),
    ...(apiKey.length > 0 ? { apiKey } : {}),
  };
}

export function llmSettingsSourceLabel(settings: LlmSettingsDto): string {
  if (settings.source === "server-default") return "使用服务端默认配置";
  if (settings.apiKeyHint !== null) return `已保存 ${settings.apiKeyHint}`;
  return "已保存";
}
