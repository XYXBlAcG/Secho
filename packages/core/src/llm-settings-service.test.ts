import { LlmError } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { createSecretCipher } from "./crypto.ts";
import type { HostnameResolver } from "./llm-base-url.ts";
import { LlmProviderConfigSettingsAdapter } from "./llm-provider-config-adapter.ts";
import type { ProviderBuildInput } from "./llm-provider-config-rules.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";
import { LlmSettingsService } from "./llm-settings-service.ts";
import type { LlmProviderSettingsRepository } from "./ports.ts";
import {
  InMemoryLlmProviderConfigRepository,
  StubLlmProvider,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

function createSettingsStore(): {
  configs: InMemoryLlmProviderConfigRepository;
  settings: LlmProviderSettingsRepository;
} {
  const configs = new InMemoryLlmProviderConfigRepository();
  return { configs, settings: new LlmProviderConfigSettingsAdapter(configs) };
}

const MATERIAL = "0123456789abcdef0123456789abcdef";

const PUBLIC_ADDRESS = "93.184.216.34";

function createService(
  overrides: {
    failing?: boolean;
    fallback?: StubLlmProvider;
    allowPrivateBaseUrls?: boolean;
    resolveHostname?: HostnameResolver;
    settings?: LlmProviderSettingsRepository;
  } = {},
) {
  const settings = overrides.settings ?? createSettingsStore().settings;
  const captured: ProviderBuildInput[] = [];
  const fallback = overrides.fallback ?? new StubLlmProvider({ text: "fallback" });
  const service = new LlmSettingsService({
    settings,
    cipher: createSecretCipher(MATERIAL),
    ids: createSequentialIds(),
    clock: createFixedClock(),
    providerBuilder: (input) => {
      captured.push(input);
      if (overrides.failing) {
        return {
          generateText: async () => {
            throw new LlmError(`调用失败，key=${input.apiKey ?? ""}`, "http", 401);
          },
          generateObject: async () => {
            throw new LlmError("不支持", "invalid-output");
          },
        };
      }
      return new StubLlmProvider({ deltas: ["ok"] });
    },
    fallbackProvider: fallback,
    fallbackConfig: { provider: "fake", baseUrl: null, model: "server-model", hasApiKey: false },
    allowPrivateBaseUrls: overrides.allowPrivateBaseUrls ?? false,
    resolveHostname: overrides.resolveHostname ?? (async () => [PUBLIC_ADDRESS]),
  });
  return { service, settings, captured, fallback };
}

describe("LlmSettingsService", () => {
  it("reports the server default when the user has no settings", async () => {
    const { service } = createService();
    const settings = await service.get("user-1");
    expect(settings).toMatchObject({
      source: "server-default",
      provider: "fake",
      model: "server-model",
      hasApiKey: false,
    });
  });

  it("requires an API key for openai-compatible providers", async () => {
    const { service } = createService();
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "model-a",
      }),
    ).rejects.toMatchObject({ code: "missing_api_key" });
  });

  it("encrypts the key at rest and never returns it", async () => {
    const { service, settings } = createService();
    const saved = await service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      apiKey: "sk-live-secret-abcd",
    });

    expect(saved.hasApiKey).toBe(true);
    expect(saved.apiKeyHint).toBe("…abcd");
    expect(JSON.stringify(saved)).not.toContain("sk-live-secret-abcd");
    const record = await settings.findByUserId("user-1");
    expect(record?.apiKeyCiphertext).not.toContain("sk-live-secret-abcd");
  });

  it("keeps an existing key when saving without a new one", async () => {
    const { service, captured } = createService();
    await service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      apiKey: "sk-first-key-1234",
    });
    await service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-b",
    });

    await service.resolve("user-1");
    expect(captured.at(-1)).toMatchObject({ model: "model-b", apiKey: "sk-first-key-1234" });
  });

  it("requires a new key when switching provider", async () => {
    const { service } = createService();
    await service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      apiKey: "sk-first-key-1234",
    });
    await expect(
      service.save("user-1", {
        provider: "ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "llama",
      }),
    ).resolves.toMatchObject({ provider: "ollama", hasApiKey: false });
  });

  it("resolves the fallback provider without settings", async () => {
    const { service, fallback } = createService();
    await expect(service.resolve("user-1")).resolves.toEqual({
      provider: fallback,
      model: "server-model",
    });
  });

  it("detects tampered ciphertext", async () => {
    const { service, settings } = createService();
    await service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      apiKey: "sk-live-secret-abcd",
    });
    const record = await settings.findByUserId("user-1");
    if (!record?.apiKeyCiphertext) throw new Error("缺少密文");
    const parts = record.apiKeyCiphertext.split(".");
    const tag = parts[2] ?? "";
    parts[2] = `${tag[0] === "a" ? "b" : "a"}${tag.slice(1)}`;
    await settings.upsert({
      ...record,
      apiKeyCiphertext: parts.join("."),
    });
    await expect(service.resolve("user-1")).rejects.toMatchObject({ code: "settings_unavailable" });
  });

  it("validates base urls", async () => {
    const { service } = createService();
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "http://api.example.com/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).rejects.toThrow(/HTTPS/);
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).resolves.toMatchObject({ baseUrl: "https://api.example.com/v1" });
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "http://localhost:8080/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).rejects.toThrow(/内网地址/);
  });

  it("rejects ip literals in loopback, private and reserved ranges", async () => {
    const { service, captured } = createService();
    for (const baseUrl of [
      "https://127.0.0.1/v1",
      "https://10.0.0.1/v1",
      "https://172.20.0.1/v1",
      "https://192.168.1.1/v1",
      "https://169.254.169.254/v1",
      "https://100.64.0.1/v1",
      "https://0.0.0.0/v1",
      "https://224.0.0.1/v1",
      "https://[::1]/v1",
      "https://[fd00::1]/v1",
      "https://[fe80::1]/v1",
      "https://[::ffff:127.0.0.1]/v1",
    ]) {
      await expect(
        service.save("user-1", {
          provider: "openai-compatible",
          baseUrl,
          model: "model-a",
          apiKey: "sk-key",
        }),
      ).rejects.toMatchObject({ code: "invalid_settings" });
    }
    expect(captured).toHaveLength(0);
  });

  it("rejects hostnames resolved to private or mixed addresses", async () => {
    const resolved: string[] = [];
    const { service } = createService({
      resolveHostname: async (hostname) => {
        resolved.push(hostname);
        if (hostname === "mixed.example.com") return [PUBLIC_ADDRESS, "10.0.0.1"];
        if (hostname === "v6.example.com") return ["fc00::1"];
        if (hostname === "v4.example.com") return ["192.168.0.10"];
        return [PUBLIC_ADDRESS];
      },
    });
    for (const hostname of ["mixed.example.com", "v6.example.com", "v4.example.com"]) {
      await expect(
        service.save("user-1", {
          provider: "openai-compatible",
          baseUrl: `https://${hostname}/v1`,
          model: "model-a",
          apiKey: "sk-key",
        }),
      ).rejects.toThrow(/内网地址/);
    }
    expect(resolved).toEqual(["mixed.example.com", "v6.example.com", "v4.example.com"]);
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "https://public.example.com/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).resolves.toMatchObject({ baseUrl: "https://public.example.com/v1" });
  });

  it("rejects unresolvable hostnames before building a provider", async () => {
    const { service, captured } = createService({
      resolveHostname: async () => {
        throw new Error("dns unavailable");
      },
    });
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "https://missing.example.com/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).rejects.toMatchObject({ code: "invalid_settings" });
    await expect(
      service.test("user-1", {
        provider: "openai-compatible",
        baseUrl: "https://missing.example.com/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).rejects.toMatchObject({ code: "invalid_settings" });
    expect(captured).toHaveLength(0);
  });

  it("keeps the local ollama exception but blocks other private targets", async () => {
    const { service } = createService({
      resolveHostname: async (hostname) => {
        if (hostname === "ollama.internal") return ["127.0.0.1"];
        return [PUBLIC_ADDRESS];
      },
    });
    await expect(
      service.save("user-1", { provider: "ollama", model: "llama3" }),
    ).resolves.toMatchObject({ baseUrl: "http://127.0.0.1:11434/v1" });
    await expect(
      service.save("user-1", {
        provider: "ollama",
        baseUrl: "http://localhost:11434/v1",
        model: "llama3",
      }),
    ).resolves.toMatchObject({ baseUrl: "http://localhost:11434/v1" });
    await expect(
      service.save("user-1", {
        provider: "ollama",
        baseUrl: "https://ollama.internal:11434/v1",
        model: "llama3",
      }),
    ).resolves.toMatchObject({ baseUrl: "https://ollama.internal:11434/v1" });
    await expect(
      service.save("user-1", {
        provider: "ollama",
        baseUrl: "https://10.0.0.1:11434/v1",
        model: "llama3",
      }),
    ).rejects.toThrow(/内网地址/);
  });

  it("allows private targets when the deployment enables them", async () => {
    const { service } = createService({ allowPrivateBaseUrls: true });
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "https://10.0.0.1/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).resolves.toMatchObject({ baseUrl: "https://10.0.0.1/v1" });
    await expect(
      service.save("user-1", {
        provider: "openai-compatible",
        baseUrl: "http://127.0.0.1:8080/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).resolves.toMatchObject({ baseUrl: "http://127.0.0.1:8080/v1" });
  });

  it("revalidates the stored base url when resolving", async () => {
    const settings = createSettingsStore().settings;
    const permissive = createService({ allowPrivateBaseUrls: true, settings });
    await permissive.service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://10.0.0.1/v1",
      model: "model-a",
      apiKey: "sk-key",
    });
    const strict = createService({ settings });
    await expect(strict.service.resolve("user-1")).rejects.toMatchObject({
      code: "invalid_settings",
    });
  });

  it("defaults the ollama base url", async () => {
    const { service } = createService();
    const saved = await service.save("user-1", { provider: "ollama", model: "llama3" });
    expect(saved.baseUrl).toBe("http://127.0.0.1:11434/v1");
  });

  it("clears settings back to the server default", async () => {
    const { service } = createService();
    await service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      apiKey: "sk-key",
    });
    await service.clear("user-1");
    await expect(service.get("user-1")).resolves.toMatchObject({ source: "server-default" });
  });

  it("tests a connection and sanitizes the key from errors", async () => {
    const success = createService();
    await expect(
      success.service.test("user-1", {
        provider: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "model-a",
        apiKey: "sk-secret",
      }),
    ).resolves.toMatchObject({ ok: true, model: "model-a" });

    const failing = createService({ failing: true });
    const result = await failing.service.test("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      apiKey: "sk-secret",
    });
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain("sk-secret");
    expect(result.message).toContain("***");
  });

  it("rejects invalid models", async () => {
    const { service } = createService();
    await expect(service.save("user-1", { provider: "fake", model: "  " })).rejects.toBeInstanceOf(
      LlmSettingsError,
    );
  });

  it("stores the legacy settings as the active default provider config", async () => {
    const { configs, settings } = createSettingsStore();
    const { service } = createService({ settings });
    await service.save("user-1", {
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      apiKey: "sk-legacy-key",
    });
    const records = await configs.listByUser("user-1");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ name: "默认配置", isActive: true, model: "model-a" });

    await service.save("user-1", { provider: "ollama", model: "llama3" });
    const updated = await configs.listByUser("user-1");
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({ id: records[0]?.id, provider: "ollama", isActive: true });

    await service.clear("user-1");
    expect(await configs.listByUser("user-1")).toHaveLength(0);
  });
});
