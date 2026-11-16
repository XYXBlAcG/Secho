import type {
  CreateLlmProviderConfigInput,
  LlmProviderConfigDto,
  LlmSettingsTestResult,
  UpdateLlmProviderConfigInput,
} from "@secho/contracts";
import type { SecretCipher } from "./crypto.ts";
import { toLlmProviderConfigDto } from "./dto.ts";
import type { LlmProviderConfig } from "./entities.ts";
import { LlmBaseUrlValidator } from "./llm-base-url.ts";
import type { HostnameResolver } from "./llm-base-url.ts";
import {
  LlmProviderConfigRules,
  LlmProviderConnectionTester,
} from "./llm-provider-config-rules.ts";
import type { LlmProviderBuilder } from "./llm-provider-config-rules.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";
import type { Clock, IdGenerator, LlmProviderConfigRepository } from "./ports.ts";

export interface LlmProviderConfigServiceDependencies {
  configs: LlmProviderConfigRepository;
  cipher: SecretCipher;
  ids: IdGenerator;
  clock: Clock;
  providerBuilder: LlmProviderBuilder;
  allowPrivateBaseUrls: boolean;
  resolveHostname?: HostnameResolver;
}

export class LlmProviderConfigService {
  private readonly deps: LlmProviderConfigServiceDependencies;
  private readonly rules: LlmProviderConfigRules;
  private readonly tester: LlmProviderConnectionTester;

  constructor(deps: LlmProviderConfigServiceDependencies) {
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

  async list(ownerId: string): Promise<LlmProviderConfigDto[]> {
    const configs = await this.deps.configs.listByUser(ownerId);
    return configs.map(toLlmProviderConfigDto);
  }

  async create(
    ownerId: string,
    input: CreateLlmProviderConfigInput,
  ): Promise<LlmProviderConfigDto> {
    const existing = await this.deps.configs.listByUser(ownerId);
    const name = input.name.trim();
    if (existing.some((config) => config.name === name))
      throw new LlmSettingsError("name_conflict", "配置名称已存在");
    const resolved = await this.rules.resolve(null, input);
    const now = this.deps.clock.now();
    const config: LlmProviderConfig = {
      id: this.deps.ids.next(),
      userId: ownerId,
      name,
      provider: resolved.provider,
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      apiKeyCiphertext: resolved.apiKeyCiphertext,
      apiKeyHint: resolved.apiKeyHint,
      isActive: existing.length === 0,
      createdAt: now,
      updatedAt: now,
    };
    return toLlmProviderConfigDto(await this.deps.configs.create(config));
  }

  async update(
    ownerId: string,
    configId: string,
    input: UpdateLlmProviderConfigInput,
  ): Promise<LlmProviderConfigDto> {
    const existing = await this.requireConfig(ownerId, configId);
    const name = input.name === undefined ? existing.name : input.name.trim();
    if (name !== existing.name) await this.ensureNameAvailable(ownerId, name, existing.id);
    const resolved = await this.rules.resolve(existing, {
      provider: input.provider ?? existing.provider,
      baseUrl: input.baseUrl,
      model: input.model ?? existing.model,
      apiKey: input.apiKey,
    });
    const updated: LlmProviderConfig = {
      ...existing,
      name,
      provider: resolved.provider,
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      apiKeyCiphertext: resolved.apiKeyCiphertext,
      apiKeyHint: resolved.apiKeyHint,
      updatedAt: this.deps.clock.now(),
    };
    return toLlmProviderConfigDto(await this.deps.configs.update(updated));
  }

  async delete(ownerId: string, configId: string): Promise<void> {
    const config = await this.requireConfig(ownerId, configId);
    await this.deps.configs.delete(config.id);
    if (!config.isActive) return;
    const remaining = await this.deps.configs.listByUser(ownerId);
    const next = remaining.sort(
      (left, right) => right.updatedAt.getTime() - left.updatedAt.getTime(),
    )[0];
    if (next) await this.deps.configs.activate(ownerId, next.id);
  }

  async activate(ownerId: string, configId: string): Promise<LlmProviderConfigDto> {
    const config = await this.requireConfig(ownerId, configId);
    const activated = await this.deps.configs.activate(ownerId, config.id);
    if (activated === null) throw new LlmSettingsError("config_not_found", "Provider 配置不存在");
    return toLlmProviderConfigDto(activated);
  }

  async test(ownerId: string, configId: string): Promise<LlmSettingsTestResult> {
    const config = await this.requireConfig(ownerId, configId);
    const baseUrl = await this.rules.validateBaseUrl(config.provider, config.baseUrl ?? undefined);
    return this.tester.test({
      provider: config.provider,
      baseUrl,
      model: config.model,
      apiKey: this.rules.decryptApiKey(config),
    });
  }

  private async requireConfig(ownerId: string, configId: string): Promise<LlmProviderConfig> {
    const config = await this.deps.configs.findById(configId);
    if (config === null || config.userId !== ownerId)
      throw new LlmSettingsError("config_not_found", "Provider 配置不存在");
    return config;
  }

  private async ensureNameAvailable(
    ownerId: string,
    name: string,
    exceptId: string,
  ): Promise<void> {
    const configs = await this.deps.configs.listByUser(ownerId);
    if (configs.some((config) => config.name === name && config.id !== exceptId))
      throw new LlmSettingsError("name_conflict", "配置名称已存在");
  }
}
