import { LlmError } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { createSecretCipher } from "./crypto.ts";
import {
  LlmSettingsError,
  LlmSettingsService,
  type ProviderBuildInput,
} from "./llm-settings-service.ts";
import {
  InMemoryLlmSettingsRepository,
  StubLlmProvider,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const MATERIAL = "0123456789abcdef0123456789abcdef";

function createService(
  overrides: {
    failing?: boolean;
    fallback?: StubLlmProvider;
  } = {},
) {
  const settings = new InMemoryLlmSettingsRepository();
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
    await settings.upsert({
      ...record,
      apiKeyCiphertext: `${record.apiKeyCiphertext.slice(0, -2)}aa`,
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
        baseUrl: "http://localhost:8080/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).resolves.toMatchObject({ baseUrl: "http://localhost:8080/v1" });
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
});
