import type {
  LlmProviderOption,
  LlmSettingsDto,
  LlmSettingsTestResult,
  SaveLlmSettingsInput,
} from "@secho/contracts";
import { LlmError } from "@secho/contracts";
import type { LlmProviderName, LlmProviderSettingsRecord } from "./entities.ts";
import { SecretDecryptionError, maskSecret } from "./crypto.ts";
import type { SecretCipher } from "./crypto.ts";
import type {
  Clock,
  IdGenerator,
  LlmProviderResolver,
  LlmProviderSettingsRepository,
  LlmRuntime,
} from "./ports.ts";
import type { LlmProvider } from "@secho/contracts";

export interface FallbackLlmConfig {
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  hasApiKey: boolean;
}

export interface ProviderBuildInput {
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  apiKey: string | null;
  sessionKey?: string;
}

export type LlmProviderBuilder = (input: ProviderBuildInput) => LlmProvider;

export interface LlmSettingsDependencies {
  settings: LlmProviderSettingsRepository;
  cipher: SecretCipher;
  ids: IdGenerator;
  clock: Clock;
  providerBuilder: LlmProviderBuilder;
  fallbackProvider: LlmProvider;
  fallbackConfig: FallbackLlmConfig;
}

export type LlmSettingsErrorCode = "invalid_settings" | "missing_api_key" | "settings_unavailable";

export class LlmSettingsError extends Error {
  readonly code: LlmSettingsErrorCode;

  constructor(code: LlmSettingsErrorCode, message: string) {
    super(message);
    this.name = "LlmSettingsError";
    this.code = code;
  }
}

function normalizeBaseUrl(provider: LlmProviderName, raw: string | undefined): string | null {
  if (provider === "fake") return null;
  const value = raw?.trim() ?? "";
  if (value.length === 0) {
    if (provider === "ollama") return "http://127.0.0.1:11434/v1";
    throw new LlmSettingsError("invalid_settings", "需要填写 Base URL");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LlmSettingsError("invalid_settings", "Base URL 不是合法 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new LlmSettingsError("invalid_settings", "Base URL 只支持 http/https");
  const localHost =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  if (url.protocol !== "https:" && !localHost)
    throw new LlmSettingsError("invalid_settings", "远程 Base URL 必须使用 HTTPS");
  return url.toString().replace(/\/+$/, "");
}

function providerRequiresApiKey(provider: LlmProviderName): boolean {
  return provider === "openai-compatible";
}

interface ResolvedConfig {
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  apiKey: string | null;
  apiKeyCiphertext: string | null;
  apiKeyHint: string | null;
}

function toDto(record: LlmProviderSettingsRecord): LlmSettingsDto {
  return {
    provider: record.provider,
    baseUrl: record.baseUrl,
    model: record.model,
    hasApiKey: record.apiKeyCiphertext !== null,
    apiKeyHint: record.apiKeyHint,
    source: "user",
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class LlmSettingsService implements LlmProviderResolver {
  private readonly deps: LlmSettingsDependencies;

  constructor(deps: LlmSettingsDependencies) {
    this.deps = deps;
  }

  async get(userId: string): Promise<LlmSettingsDto> {
    const record = await this.deps.settings.findByUserId(userId);
    if (record) return toDto(record);
    const fallback = this.deps.fallbackConfig;
    return {
      provider: fallback.provider,
      baseUrl: fallback.baseUrl,
      model: fallback.model,
      hasApiKey: fallback.hasApiKey,
      apiKeyHint: null,
      source: "server-default",
      updatedAt: null,
    };
  }

  async save(userId: string, input: SaveLlmSettingsInput): Promise<LlmSettingsDto> {
    const existing = await this.deps.settings.findByUserId(userId);
    const resolved = this.resolveInput(existing, input);
    const now = this.deps.clock.now();
    const record: LlmProviderSettingsRecord = {
      id: existing?.id ?? this.deps.ids.next(),
      userId,
      provider: resolved.provider,
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      apiKeyCiphertext: resolved.apiKeyCiphertext,
      apiKeyHint: resolved.apiKeyHint,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const saved = await this.deps.settings.upsert(record);
    return toDto(saved);
  }

  async clear(userId: string): Promise<void> {
    await this.deps.settings.deleteByUserId(userId);
  }

  async test(userId: string, input: SaveLlmSettingsInput): Promise<LlmSettingsTestResult> {
    const existing = await this.deps.settings.findByUserId(userId);
    const resolved = this.resolveInput(existing, input);
    const provider = this.deps.providerBuilder({
      provider: resolved.provider,
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      apiKey: resolved.apiKey,
    });
    const startedAt = this.deps.clock.now().getTime();
    try {
      const result = await provider.generateText({
        model: resolved.model,
        system: "只回复 ok。",
        messages: [{ role: "user", content: "ping" }],
        temperature: 0,
        maxOutputTokens: 8,
      });
      return {
        ok: true,
        model: resolved.model,
        latencyMs: Math.max(0, this.deps.clock.now().getTime() - startedAt),
        message: this.sanitize(result.text.slice(0, 120), resolved.apiKey),
      };
    } catch (error) {
      return {
        ok: false,
        model: resolved.model,
        latencyMs: null,
        message:
          error instanceof LlmError
            ? this.sanitize(error.message, resolved.apiKey)
            : "连接失败，请检查配置",
      };
    }
  }

  async resolve(userId: string, sessionKey?: string): Promise<LlmRuntime> {
    const record = await this.deps.settings.findByUserId(userId);
    if (!record)
      return { provider: this.deps.fallbackProvider, model: this.deps.fallbackConfig.model };
    const apiKey = this.decryptApiKey(record);
    return {
      provider: this.deps.providerBuilder({
        provider: record.provider,
        baseUrl: record.baseUrl,
        model: record.model,
        apiKey,
        ...(sessionKey === undefined ? {} : { sessionKey }),
      }),
      model: record.model,
    };
  }

  private resolveInput(
    existing: LlmProviderSettingsRecord | null,
    input: SaveLlmSettingsInput,
  ): ResolvedConfig {
    const provider = input.provider;
    const baseUrl = normalizeBaseUrl(provider, input.baseUrl);
    const model = input.model.trim();
    if (model.length === 0) throw new LlmSettingsError("invalid_settings", "需要填写模型名称");
    const keepExistingKey =
      input.apiKey === undefined &&
      existing !== null &&
      existing.provider === provider &&
      existing.apiKeyCiphertext !== null;
    if (input.apiKey !== undefined) {
      return {
        provider,
        baseUrl,
        model,
        apiKey: input.apiKey,
        apiKeyCiphertext: this.deps.cipher.encrypt(input.apiKey),
        apiKeyHint: maskSecret(input.apiKey),
      };
    }
    if (keepExistingKey && existing !== null) {
      return {
        provider,
        baseUrl,
        model,
        apiKey: this.decryptApiKey(existing),
        apiKeyCiphertext: existing.apiKeyCiphertext,
        apiKeyHint: existing.apiKeyHint,
      };
    }
    if (providerRequiresApiKey(provider))
      throw new LlmSettingsError("missing_api_key", "需要填写 API Key");
    return { provider, baseUrl, model, apiKey: null, apiKeyCiphertext: null, apiKeyHint: null };
  }

  private decryptApiKey(record: LlmProviderSettingsRecord): string | null {
    if (record.apiKeyCiphertext === null) return null;
    try {
      return this.deps.cipher.decrypt(record.apiKeyCiphertext);
    } catch (error) {
      if (error instanceof SecretDecryptionError)
        throw new LlmSettingsError(
          "settings_unavailable",
          "已保存的密钥无法解密（服务端加密密钥可能已更换），请重新保存 API Key",
        );
      throw error;
    }
  }

  private sanitize(message: string, apiKey: string | null): string {
    if (!apiKey || apiKey.length === 0) return message;
    return message.split(apiKey).join("***");
  }
}

export function providerOptionOf(provider: LlmProviderName): LlmProviderOption {
  return provider;
}
