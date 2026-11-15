import type { LlmProviderOption, LlmSettingsDto, SaveLlmSettingsInput } from "@secho/contracts";

export interface LlmSettingsFormValues {
  provider: LlmProviderOption;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export type LlmSettingsFormPatch = Partial<LlmSettingsFormValues>;

export const OPENCODE_GO_BASE_URL = "https://opencode.ai/inference/go/openai/v1";
export const OPENCODE_GO_MODEL = "deepseek-v4.1-flash";

export const LLM_PROVIDER_OPTIONS: readonly LlmProviderOption[] = [
  "openai-compatible",
  "opencode-go",
  "ollama",
  "fake",
];

export const LLM_PROVIDER_LABELS: Record<LlmProviderOption, string> = {
  "openai-compatible": "OpenAI 兼容",
  "opencode-go": "OpenCode Go",
  ollama: "Ollama",
  fake: "fake（演示）",
};

export const MODEL_PLACEHOLDER = "deepseek-chat";

export function baseUrlPlaceholder(provider: LlmProviderOption): string {
  if (provider === "ollama") return "http://127.0.0.1:11434/v1";
  if (provider === "opencode-go") return OPENCODE_GO_BASE_URL;
  return "https://api.deepseek.com/v1";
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
    return values.provider === "openai-compatible" || values.provider === "opencode-go"
      ? "填写 Base URL"
      : null;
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
