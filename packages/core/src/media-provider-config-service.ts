import type {
  CreateMediaProviderConfigInput,
  MediaProviderConfigDto,
  MediaProviderTestResultDto,
  UpdateMediaProviderConfigInput,
} from "@secho/contracts";
import { SecretDecryptionError, maskSecret } from "./crypto.ts";
import type { SecretCipher } from "./crypto.ts";
import { toMediaProviderConfigDto } from "./dto.ts";
import type { MediaProviderConfig } from "./entities.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";
import type {
  Clock,
  IdGenerator,
  MediaImageProvider,
  MediaProviderConfigRepository,
} from "./ports.ts";

export interface MediaProviderConfigServiceDependencies {
  configs: MediaProviderConfigRepository;
  cipher: SecretCipher;
  ids: IdGenerator;
  clock: Clock;
  provider: MediaImageProvider;
}

export function normalizeMediaBaseUrl(raw: string): string {
  const value = raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LlmSettingsError("invalid_settings", "Base URL 不是合法 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new LlmSettingsError("invalid_settings", "Base URL 只支持 http/https");
  if (url.hostname.length === 0)
    throw new LlmSettingsError("invalid_settings", "Base URL 缺少主机名");
  return url.toString().replace(/\/+$/, "");
}

function validateWorkflow(workflow: Record<string, unknown>): Record<string, unknown> {
  if (Object.keys(workflow).length === 0)
    throw new LlmSettingsError("invalid_settings", "工作流 JSON 不能为空对象");
  return workflow;
}

export class MediaProviderConfigService {
  private readonly deps: MediaProviderConfigServiceDependencies;

  constructor(deps: MediaProviderConfigServiceDependencies) {
    this.deps = deps;
  }

  async list(ownerId: string): Promise<MediaProviderConfigDto[]> {
    const configs = await this.deps.configs.listByUser(ownerId);
    return configs.map(toMediaProviderConfigDto);
  }

  async create(
    ownerId: string,
    input: CreateMediaProviderConfigInput,
  ): Promise<MediaProviderConfigDto> {
    const existing = await this.deps.configs.listByUser(ownerId);
    const name = input.name.trim();
    if (existing.some((config) => config.name === name))
      throw new LlmSettingsError("name_conflict", "配置名称已存在");
    const now = this.deps.clock.now();
    const config: MediaProviderConfig = {
      id: this.deps.ids.next(),
      userId: ownerId,
      name,
      kind: "comfyui",
      baseUrl: normalizeMediaBaseUrl(input.baseUrl),
      apiKeyCiphertext: input.apiKey === undefined ? null : this.deps.cipher.encrypt(input.apiKey),
      apiKeyHint: input.apiKey === undefined ? null : maskSecret(input.apiKey),
      workflow: input.workflow === undefined ? {} : validateWorkflow(input.workflow),
      mapping: input.mapping,
      isActive: existing.length === 0,
      createdAt: now,
      updatedAt: now,
    };
    return toMediaProviderConfigDto(await this.deps.configs.create(config));
  }

  async update(
    ownerId: string,
    configId: string,
    input: UpdateMediaProviderConfigInput,
  ): Promise<MediaProviderConfigDto> {
    const existing = await this.requireConfig(ownerId, configId);
    const name = input.name === undefined ? existing.name : input.name.trim();
    if (name !== existing.name) await this.ensureNameAvailable(ownerId, name, existing.id);
    const apiKeyCiphertext =
      input.apiKey === undefined
        ? existing.apiKeyCiphertext
        : input.apiKey === null
          ? null
          : this.deps.cipher.encrypt(input.apiKey);
    const apiKeyHint =
      input.apiKey === undefined
        ? existing.apiKeyHint
        : input.apiKey === null
          ? null
          : maskSecret(input.apiKey);
    const updated: MediaProviderConfig = {
      ...existing,
      name,
      baseUrl:
        input.baseUrl === undefined ? existing.baseUrl : normalizeMediaBaseUrl(input.baseUrl),
      workflow: input.workflow === undefined ? existing.workflow : validateWorkflow(input.workflow),
      mapping: input.mapping ?? existing.mapping,
      apiKeyCiphertext,
      apiKeyHint,
      updatedAt: this.deps.clock.now(),
    };
    return toMediaProviderConfigDto(await this.deps.configs.update(updated));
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

  async activate(ownerId: string, configId: string): Promise<MediaProviderConfigDto> {
    const config = await this.requireConfig(ownerId, configId);
    const activated = await this.deps.configs.activate(ownerId, config.id);
    if (activated === null)
      throw new LlmSettingsError("config_not_found", "媒体 Provider 配置不存在");
    return toMediaProviderConfigDto(activated);
  }

  async test(ownerId: string, configId: string): Promise<MediaProviderTestResultDto> {
    const config = await this.requireConfig(ownerId, configId);
    return this.deps.provider.testConnection({
      baseUrl: config.baseUrl,
      apiKey: this.decryptApiKey(config),
    });
  }

  private decryptApiKey(config: MediaProviderConfig): string | null {
    if (config.apiKeyCiphertext === null) return null;
    try {
      return this.deps.cipher.decrypt(config.apiKeyCiphertext);
    } catch (error) {
      if (error instanceof SecretDecryptionError)
        throw new LlmSettingsError(
          "settings_unavailable",
          "已保存的密钥无法解密（服务端加密密钥可能已更换），请重新保存 API Key",
        );
      throw error;
    }
  }

  private async requireConfig(ownerId: string, configId: string): Promise<MediaProviderConfig> {
    const config = await this.deps.configs.findById(configId);
    if (config === null || config.userId !== ownerId)
      throw new LlmSettingsError("config_not_found", "媒体 Provider 配置不存在");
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
