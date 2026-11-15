import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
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

export type HostnameResolver = (hostname: string) => Promise<string[]>;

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

export type LlmSettingsErrorCode = "invalid_settings" | "missing_api_key" | "settings_unavailable";

export class LlmSettingsError extends Error {
  readonly code: LlmSettingsErrorCode;

  constructor(code: LlmSettingsErrorCode, message: string) {
    super(message);
    this.name = "LlmSettingsError";
    this.code = code;
  }
}

const blockedAddresses = new BlockList();
blockedAddresses.addSubnet("0.0.0.0", 8, "ipv4");
blockedAddresses.addSubnet("10.0.0.0", 8, "ipv4");
blockedAddresses.addSubnet("100.64.0.0", 10, "ipv4");
blockedAddresses.addSubnet("127.0.0.0", 8, "ipv4");
blockedAddresses.addSubnet("169.254.0.0", 16, "ipv4");
blockedAddresses.addSubnet("172.16.0.0", 12, "ipv4");
blockedAddresses.addSubnet("192.0.0.0", 24, "ipv4");
blockedAddresses.addSubnet("192.0.2.0", 24, "ipv4");
blockedAddresses.addSubnet("192.168.0.0", 16, "ipv4");
blockedAddresses.addSubnet("198.18.0.0", 15, "ipv4");
blockedAddresses.addSubnet("198.51.100.0", 24, "ipv4");
blockedAddresses.addSubnet("203.0.113.0", 24, "ipv4");
blockedAddresses.addSubnet("224.0.0.0", 4, "ipv4");
blockedAddresses.addSubnet("240.0.0.0", 4, "ipv4");
blockedAddresses.addAddress("::", "ipv6");
blockedAddresses.addAddress("::1", "ipv6");
blockedAddresses.addSubnet("64:ff9b::", 96, "ipv6");
blockedAddresses.addSubnet("64:ff9b:1::", 48, "ipv6");
blockedAddresses.addSubnet("fc00::", 7, "ipv6");
blockedAddresses.addSubnet("fe80::", 10, "ipv6");
blockedAddresses.addSubnet("fec0::", 10, "ipv6");
blockedAddresses.addSubnet("ff00::", 8, "ipv6");

const loopbackAddresses = new BlockList();
loopbackAddresses.addSubnet("127.0.0.0", 8, "ipv4");
loopbackAddresses.addAddress("::1", "ipv6");

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function isLocalhostName(hostname: string): boolean {
  const name = hostname.endsWith(".") ? hostname.slice(0, -1) : hostname;
  return name === "localhost" || name.endsWith(".localhost");
}

function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blockedAddresses.check(address, "ipv4");
  if (family === 6) return blockedAddresses.check(address, "ipv6");
  return true;
}

function isLoopbackAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return loopbackAddresses.check(address, "ipv4");
  if (family === 6) return loopbackAddresses.check(address, "ipv6");
  return false;
}

async function resolveHostnameWithDns(hostname: string): Promise<string[]> {
  try {
    const records = await lookup(hostname, { all: true, verbatim: true });
    return records.map((record) => record.address);
  } catch {
    throw new LlmSettingsError("invalid_settings", "Base URL 主机名无法解析");
  }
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
  private readonly resolveHostname: HostnameResolver;

  constructor(deps: LlmSettingsDependencies) {
    this.deps = deps;
    this.resolveHostname = deps.resolveHostname ?? resolveHostnameWithDns;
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
    const resolved = await this.resolveInput(existing, input);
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
    const resolved = await this.resolveInput(existing, input);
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
    const baseUrl = await this.validateBaseUrl(record.provider, record.baseUrl ?? undefined);
    const apiKey = this.decryptApiKey(record);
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

  private async resolveAddresses(hostname: string): Promise<string[]> {
    if (isLocalhostName(hostname)) return ["127.0.0.1", "::1"];
    if (isIP(hostname) !== 0) return [hostname];
    let addresses: string[];
    try {
      addresses = await this.resolveHostname(hostname);
    } catch {
      throw new LlmSettingsError("invalid_settings", "Base URL 主机名无法解析");
    }
    if (addresses.length === 0)
      throw new LlmSettingsError("invalid_settings", "Base URL 主机名无法解析");
    return addresses.map((address) => stripIpv6Brackets(address));
  }

  private async validateBaseUrl(
    provider: LlmProviderName,
    raw: string | undefined,
  ): Promise<string | null> {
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
    const hostname = stripIpv6Brackets(url.hostname).toLowerCase();
    const localhostHost = isLocalhostName(hostname) || isLoopbackAddress(hostname);
    if (url.protocol !== "https:" && !localhostHost)
      throw new LlmSettingsError("invalid_settings", "远程 Base URL 必须使用 HTTPS");
    const addresses = await this.resolveAddresses(hostname);
    const internal = addresses.some((address) => isBlockedAddress(address));
    const ollamaLoopback =
      provider === "ollama" && addresses.every((address) => isLoopbackAddress(address));
    if (internal && !this.deps.allowPrivateBaseUrls && !ollamaLoopback)
      throw new LlmSettingsError("invalid_settings", "Base URL 指向内网地址，已被拒绝");
    return url.toString().replace(/\/+$/, "");
  }

  private async resolveInput(
    existing: LlmProviderSettingsRecord | null,
    input: SaveLlmSettingsInput,
  ): Promise<ResolvedConfig> {
    const provider = input.provider;
    const baseUrl = await this.validateBaseUrl(provider, input.baseUrl);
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
