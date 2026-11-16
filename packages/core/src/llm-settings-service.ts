import type {
  LlmProvider,
  LlmSettingsDto,
  LlmSettingsTestResult,
  SaveLlmSettingsInput,
} from "@secho/contracts";
import type { SecretCipher } from "./crypto.ts";
import type { LlmProviderName, LlmProviderSettingsRecord } from "./entities.ts";
import { LlmBaseUrlValidator } from "./llm-base-url.ts";
import type { HostnameResolver } from "./llm-base-url.ts";
import {
  LlmProviderConfigRules,
  LlmProviderConnectionTester,
} from "./llm-provider-config-rules.ts";
import type { LlmProviderBuilder } from "./llm-provider-config-rules.ts";
import type {
  Clock,
  IdGenerator,
  LlmProviderResolver,
  LlmProviderSettingsRepository,
  LlmRuntime,
} from "./ports.ts";

export interface FallbackLlmConfig {
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  hasApiKey: boolean;
}

export interface LlmSettingsDependencies {
  settings: LlmProviderSettingsRepository;
  cipher: SecretCipher;
  ids: IdGenerator;
  clock: Clock;
  providerBuilder: LlmProviderBuilder;
  fallbackProvider: LlmProvider;
  fallbackConfig: FallbackLlmConfig;
  allowPrivateBaseUrls: boolean;
  resolveHostname?: HostnameResolver;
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
  private readonly rules: LlmProviderConfigRules;
  private readonly tester: LlmProviderConnectionTester;

  constructor(deps: LlmSettingsDependencies) {
    this.deps = deps;
    this.rules = new LlmProviderConfigRules({
      cipher: deps.cipher,
      baseUrlValidator: new LlmBaseUrlValidator({
        allowPrivateBaseUrls: deps.allowPrivateBaseUrls,
        ...(deps.resolveHostname === undefined ? {} : { resolveHostname: deps.resolveHostname }),
      }),
    });
    this.tester = new LlmProviderConnectionTester({
      clock: deps.clock,
      providerBuilder: deps.providerBuilder,
    });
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
    const resolved = await this.rules.resolve(existing, input);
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
    return toDto(await this.deps.settings.upsert(record));
  }

  async clear(userId: string): Promise<void> {
    await this.deps.settings.deleteByUserId(userId);
  }

  async test(userId: string, input: SaveLlmSettingsInput): Promise<LlmSettingsTestResult> {
    const existing = await this.deps.settings.findByUserId(userId);
    const resolved = await this.rules.resolve(existing, input);
    return this.tester.test(resolved);
  }

  async resolve(userId: string, sessionKey?: string): Promise<LlmRuntime> {
    const record = await this.deps.settings.findByUserId(userId);
    if (!record)
      return { provider: this.deps.fallbackProvider, model: this.deps.fallbackConfig.model };
    const baseUrl = await this.rules.validateBaseUrl(record.provider, record.baseUrl ?? undefined);
    const apiKey = this.rules.decryptApiKey(record);
    return {
      provider: this.deps.providerBuilder({
        provider: record.provider,
        baseUrl,
        model: record.model,
        apiKey,
        ...(sessionKey === undefined ? {} : { sessionKey }),
      }),
      model: record.model,
    };
  }
}
