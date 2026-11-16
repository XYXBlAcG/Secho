import { LlmError } from "@secho/contracts";
import type { LlmProvider, LlmSettingsTestResult } from "@secho/contracts";
import { SecretDecryptionError, maskSecret } from "./crypto.ts";
import type { SecretCipher } from "./crypto.ts";
import type { LlmProviderName } from "./entities.ts";
import type { LlmBaseUrlValidator } from "./llm-base-url.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";
import type { Clock } from "./ports.ts";

export interface ProviderBuildInput {
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  apiKey: string | null;
  sessionKey?: string;
}

export type LlmProviderBuilder = (input: ProviderBuildInput) => LlmProvider;

export interface ProviderConfigSource {
  provider: LlmProviderName;
  baseUrl: string | null;
  apiKeyCiphertext: string | null;
  apiKeyHint: string | null;
}

export interface ProviderConfigInput {
  provider: LlmProviderName;
  baseUrl?: string | undefined;
  model: string;
  apiKey?: string | null | undefined;
}

export interface ResolvedProviderConfig {
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  apiKey: string | null;
  apiKeyCiphertext: string | null;
  apiKeyHint: string | null;
}

export interface LlmProviderConfigRulesDependencies {
  cipher: SecretCipher;
  baseUrlValidator: LlmBaseUrlValidator;
}

function providerRequiresApiKey(provider: LlmProviderName): boolean {
  return provider === "openai-compatible" || provider === "opencode-go";
}

export class LlmProviderConfigRules {
  private readonly deps: LlmProviderConfigRulesDependencies;

  constructor(deps: LlmProviderConfigRulesDependencies) {
    this.deps = deps;
  }

  async resolve(
    existing: ProviderConfigSource | null,
    input: ProviderConfigInput,
  ): Promise<ResolvedProviderConfig> {
    const provider = input.provider;
    const rawBaseUrl =
      input.baseUrl !== undefined ? input.baseUrl : (existing?.baseUrl ?? undefined);
    const baseUrl = await this.deps.baseUrlValidator.validate(provider, rawBaseUrl);
    const model = input.model.trim();
    if (model.length === 0) throw new LlmSettingsError("invalid_settings", "需要填写模型名称");
    const key = this.resolveKey(existing, provider, input.apiKey);
    if (providerRequiresApiKey(provider) && key.apiKey === null)
      throw new LlmSettingsError("missing_api_key", "需要填写 API Key");
    return { provider, baseUrl, model, ...key };
  }

  validateBaseUrl(provider: LlmProviderName, raw: string | undefined): Promise<string | null> {
    return this.deps.baseUrlValidator.validate(provider, raw);
  }

  decryptApiKey(record: { apiKeyCiphertext: string | null }): string | null {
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

  private resolveKey(
    existing: ProviderConfigSource | null,
    provider: LlmProviderName,
    input: string | null | undefined,
  ): Pick<ResolvedProviderConfig, "apiKey" | "apiKeyCiphertext" | "apiKeyHint"> {
    if (input === undefined && existing !== null && existing.provider === provider) {
      return {
        apiKey: this.decryptApiKey(existing),
        apiKeyCiphertext: existing.apiKeyCiphertext,
        apiKeyHint: existing.apiKeyHint,
      };
    }
    if (input === undefined || input === null)
      return { apiKey: null, apiKeyCiphertext: null, apiKeyHint: null };
    return {
      apiKey: input,
      apiKeyCiphertext: this.deps.cipher.encrypt(input),
      apiKeyHint: maskSecret(input),
    };
  }
}

export interface LlmProviderConnectionTesterDependencies {
  clock: Clock;
  providerBuilder: LlmProviderBuilder;
}

export class LlmProviderConnectionTester {
  private readonly deps: LlmProviderConnectionTesterDependencies;

  constructor(deps: LlmProviderConnectionTesterDependencies) {
    this.deps = deps;
  }

  async test(config: {
    provider: LlmProviderName;
    baseUrl: string | null;
    model: string;
    apiKey: string | null;
  }): Promise<LlmSettingsTestResult> {
    const provider = this.deps.providerBuilder({
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      apiKey: config.apiKey,
    });
    const startedAt = this.deps.clock.now().getTime();
    try {
      const result = await provider.generateText({
        model: config.model,
        system: "只回复 ok。",
        messages: [{ role: "user", content: "ping" }],
        temperature: 0,
        maxOutputTokens: 8,
      });
      return {
        ok: true,
        model: config.model,
        latencyMs: Math.max(0, this.deps.clock.now().getTime() - startedAt),
        message: this.sanitize(result.text.slice(0, 120), config.apiKey),
      };
    } catch (error) {
      return {
        ok: false,
        model: config.model,
        latencyMs: null,
        message:
          error instanceof LlmError
            ? this.sanitize(error.message, config.apiKey)
            : "连接失败，请检查配置",
      };
    }
  }

  private sanitize(message: string, apiKey: string | null): string {
    if (!apiKey || apiKey.length === 0) return message;
    return message.split(apiKey).join("***");
  }
}
