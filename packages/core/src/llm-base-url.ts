import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { LlmProviderName } from "./entities.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";

export type HostnameResolver = (hostname: string) => Promise<string[]>;

export interface LlmBaseUrlValidatorOptions {
  allowPrivateBaseUrls: boolean;
  resolveHostname?: HostnameResolver;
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

export class LlmBaseUrlValidator {
  private readonly allowPrivateBaseUrls: boolean;
  private readonly resolveHostname: HostnameResolver;

  constructor(options: LlmBaseUrlValidatorOptions) {
    this.allowPrivateBaseUrls = options.allowPrivateBaseUrls;
    this.resolveHostname = options.resolveHostname ?? resolveHostnameWithDns;
  }

  async validate(provider: LlmProviderName, raw: string | undefined): Promise<string | null> {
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
    if (internal && !this.allowPrivateBaseUrls && !ollamaLoopback)
      throw new LlmSettingsError("invalid_settings", "Base URL 指向内网地址，已被拒绝");
    return url.toString().replace(/\/+$/, "");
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
}
