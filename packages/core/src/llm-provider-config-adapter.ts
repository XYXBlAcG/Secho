import type { LlmProviderConfig, LlmProviderSettingsRecord } from "./entities.ts";
import type { LlmProviderConfigRepository, LlmProviderSettingsRepository } from "./ports.ts";

const DEFAULT_LLM_PROVIDER_CONFIG_NAME = "默认配置";

function toSettingsRecord(config: LlmProviderConfig): LlmProviderSettingsRecord {
  return {
    id: config.id,
    userId: config.userId,
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model,
    apiKeyCiphertext: config.apiKeyCiphertext,
    apiKeyHint: config.apiKeyHint,
    createdAt: config.createdAt,
    updatedAt: config.updatedAt,
  };
}

export class LlmProviderConfigSettingsAdapter implements LlmProviderSettingsRepository {
  private readonly configs: LlmProviderConfigRepository;

  constructor(configs: LlmProviderConfigRepository) {
    this.configs = configs;
  }

  async findByUserId(userId: string): Promise<LlmProviderSettingsRecord | null> {
    const active = await this.configs.findActiveByUser(userId);
    return active === null ? null : toSettingsRecord(active);
  }

  async upsert(record: LlmProviderSettingsRecord): Promise<LlmProviderSettingsRecord> {
    const active = await this.configs.findActiveByUser(record.userId);
    const saved =
      active === null
        ? await this.configs.create({
            id: record.id,
            userId: record.userId,
            name: DEFAULT_LLM_PROVIDER_CONFIG_NAME,
            provider: record.provider,
            baseUrl: record.baseUrl,
            model: record.model,
            apiKeyCiphertext: record.apiKeyCiphertext,
            apiKeyHint: record.apiKeyHint,
            isActive: true,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
          })
        : await this.configs.update({
            ...active,
            provider: record.provider,
            baseUrl: record.baseUrl,
            model: record.model,
            apiKeyCiphertext: record.apiKeyCiphertext,
            apiKeyHint: record.apiKeyHint,
            updatedAt: record.updatedAt,
          });
    return toSettingsRecord(saved);
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.configs.deleteAllByUser(userId);
  }
}
