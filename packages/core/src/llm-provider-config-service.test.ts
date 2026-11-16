import { LlmError } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { createSecretCipher } from "./crypto.ts";
import type { HostnameResolver } from "./llm-base-url.ts";
import { LlmProviderConfigService } from "./llm-provider-config-service.ts";
import type { LlmProviderBuilder } from "./llm-provider-config-rules.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";
import {
  InMemoryLlmProviderConfigRepository,
  StubLlmProvider,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const MATERIAL = "0123456789abcdef0123456789abcdef";

const PUBLIC_ADDRESS = "93.184.216.34";

const OPENAI_INPUT = {
  name: "主配置",
  provider: "openai-compatible" as const,
  baseUrl: "https://api.example.com/v1",
  model: "model-a",
  apiKey: "sk-live-secret-abcd",
};

function createService(
  overrides: {
    failing?: boolean;
    allowPrivateBaseUrls?: boolean;
    resolveHostname?: HostnameResolver;
    configs?: InMemoryLlmProviderConfigRepository;
  } = {},
) {
  const configs = overrides.configs ?? new InMemoryLlmProviderConfigRepository();
  const captured: Parameters<LlmProviderBuilder>[0][] = [];
  const clock = createFixedClock();
  const providerBuilder: LlmProviderBuilder = (input) => {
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
    return new StubLlmProvider({ text: "ok" });
  };
  const service = new LlmProviderConfigService({
    configs,
    cipher: createSecretCipher(MATERIAL),
    ids: createSequentialIds("config"),
    clock,
    providerBuilder,
    allowPrivateBaseUrls: overrides.allowPrivateBaseUrls ?? false,
    resolveHostname: overrides.resolveHostname ?? (async () => [PUBLIC_ADDRESS]),
  });
  return { service, configs, captured, clock };
}

describe("LlmProviderConfigService.create", () => {
  it("encrypts the key and masks it in list responses", async () => {
    const { service, configs } = createService();
    const created = await service.create("user-1", OPENAI_INPUT);

    expect(created).toMatchObject({
      name: "主配置",
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "model-a",
      hasApiKey: true,
      apiKeyHint: "…abcd",
      isActive: true,
    });
    expect(JSON.stringify(await service.list("user-1"))).not.toContain("sk-live-secret-abcd");
    const stored = await configs.listByUser("user-1");
    expect(stored[0]?.apiKeyCiphertext).not.toContain("sk-live-secret-abcd");
  });

  it("activates the first config automatically and keeps later ones inactive", async () => {
    const { service } = createService();
    const first = await service.create("user-1", OPENAI_INPUT);
    const second = await service.create("user-1", {
      name: "备用",
      provider: "fake",
      model: "fake-model",
    });
    expect(first.isActive).toBe(true);
    expect(second.isActive).toBe(false);
    expect((await service.list("user-1")).map((config) => config.isActive)).toEqual([true, false]);
  });

  it("rejects duplicated names per user but allows the same name for another user", async () => {
    const { service } = createService();
    await service.create("user-1", OPENAI_INPUT);
    await expect(
      service.create("user-1", { ...OPENAI_INPUT, model: "model-b" }),
    ).rejects.toMatchObject({ code: "name_conflict" });
    await expect(
      service.create("user-2", { ...OPENAI_INPUT, name: "主配置" }),
    ).resolves.toMatchObject({ name: "主配置" });
  });

  it("validates provider requirements and base urls", async () => {
    const { service } = createService();

    await expect(
      service.create("user-1", {
        name: "缺 key",
        provider: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        model: "model-a",
      }),
    ).rejects.toMatchObject({ code: "missing_api_key" });
    await expect(
      service.create("user-1", {
        name: "缺地址",
        provider: "opencode-go",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).rejects.toMatchObject({ code: "invalid_settings" });
    await expect(
      service.create("user-1", {
        name: "明文远程",
        provider: "openai-compatible",
        baseUrl: "http://api.example.com/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).rejects.toThrow(/HTTPS/);
    await expect(
      service.create("user-1", {
        name: "内网",
        provider: "openai-compatible",
        baseUrl: "https://10.0.0.1/v1",
        model: "model-a",
        apiKey: "sk-key",
      }),
    ).rejects.toThrow(/内网地址/);
  });

  it("defaults the ollama base url and accepts fake without credentials", async () => {
    const { service } = createService();
    await expect(
      service.create("user-1", { name: "本地", provider: "ollama", model: "llama3" }),
    ).resolves.toMatchObject({ baseUrl: "http://127.0.0.1:11434/v1", hasApiKey: false });
    await expect(
      service.create("user-1", { name: "离线", provider: "fake", model: "fake-model" }),
    ).resolves.toMatchObject({ baseUrl: null, hasApiKey: false });
  });

  it("rejects empty model names", async () => {
    const { service } = createService();
    await expect(
      service.create("user-1", { name: "空模型", provider: "fake", model: "  " }),
    ).rejects.toBeInstanceOf(LlmSettingsError);
  });
});

describe("LlmProviderConfigService.update", () => {
  it("renames a config and keeps the key when apiKey is omitted", async () => {
    const { service, captured } = createService();
    const created = await service.create("user-1", OPENAI_INPUT);
    const updated = await service.update("user-1", created.id, {
      name: "工作",
      model: "model-b",
    });
    expect(updated).toMatchObject({ name: "工作", model: "model-b", hasApiKey: true });
    await service.test("user-1", created.id);
    expect(captured.at(-1)).toMatchObject({ model: "model-b", apiKey: "sk-live-secret-abcd" });
  });

  it("clears a key with an explicit null", async () => {
    const { service } = createService();
    const created = await service.create("user-1", {
      name: "本地",
      provider: "ollama",
      model: "llama3",
      apiKey: "sk-ollama-key",
    });
    expect(created.hasApiKey).toBe(true);
    const cleared = await service.update("user-1", created.id, { apiKey: null });
    expect(cleared.hasApiKey).toBe(false);
    expect(cleared.apiKeyHint).toBeNull();
  });

  it("refuses to clear a key that the provider requires", async () => {
    const { service } = createService();
    const created = await service.create("user-1", OPENAI_INPUT);
    await expect(service.update("user-1", created.id, { apiKey: null })).rejects.toMatchObject({
      code: "missing_api_key",
    });
  });

  it("drops the key and recalculates the base url when switching provider", async () => {
    const { service } = createService();
    const created = await service.create("user-1", OPENAI_INPUT);
    const ollama = await service.update("user-1", created.id, { provider: "ollama" });
    expect(ollama).toMatchObject({
      provider: "ollama",
      baseUrl: "https://api.example.com/v1",
      hasApiKey: false,
    });
    await expect(
      service.update("user-1", created.id, { provider: "openai-compatible" }),
    ).rejects.toMatchObject({ code: "missing_api_key" });
    const fake = await service.update("user-1", created.id, { provider: "fake" });
    expect(fake).toMatchObject({ provider: "fake", baseUrl: null, hasApiKey: false });
  });

  it("rejects duplicated names but accepts keeping its own name", async () => {
    const { service } = createService();
    const first = await service.create("user-1", OPENAI_INPUT);
    const second = await service.create("user-1", {
      name: "备用",
      provider: "fake",
      model: "fake-model",
    });
    await expect(service.update("user-1", second.id, { name: first.name })).rejects.toMatchObject({
      code: "name_conflict",
    });
    await expect(service.update("user-1", second.id, { name: second.name })).resolves.toMatchObject(
      { name: "备用" },
    );
  });
});

describe("LlmProviderConfigService.activate and delete", () => {
  it("keeps exactly one active config per user", async () => {
    const { service } = createService();
    const first = await service.create("user-1", OPENAI_INPUT);
    const second = await service.create("user-1", {
      name: "备用",
      provider: "fake",
      model: "fake-model",
    });
    const activated = await service.activate("user-1", second.id);
    expect(activated.isActive).toBe(true);
    const configs = await service.list("user-1");
    expect(configs.filter((config) => config.isActive).map((config) => config.id)).toEqual([
      second.id,
    ]);
    expect(configs.find((config) => config.id === first.id)?.isActive).toBe(false);
  });

  it("activates the most recently updated config after deleting the active one", async () => {
    const { service, clock } = createService();
    const first = await service.create("user-1", OPENAI_INPUT);
    clock.advance(1000);
    const second = await service.create("user-1", {
      name: "备用",
      provider: "fake",
      model: "fake-model",
    });
    clock.advance(1000);
    const third = await service.create("user-1", {
      name: "第三份",
      provider: "fake",
      model: "fake-model",
    });
    expect(first.isActive).toBe(true);

    await service.delete("user-1", first.id);
    const configs = await service.list("user-1");
    expect(configs.map((config) => config.id).sort()).toEqual([second.id, third.id].sort());
    expect(configs.find((config) => config.isActive)?.id).toBe(third.id);
  });

  it("leaves no active config after deleting the last one", async () => {
    const { service } = createService();
    const created = await service.create("user-1", OPENAI_INPUT);
    await service.delete("user-1", created.id);
    await expect(service.list("user-1")).resolves.toEqual([]);
  });

  it("deleting an inactive config keeps the current active config", async () => {
    const { service } = createService();
    const first = await service.create("user-1", OPENAI_INPUT);
    const second = await service.create("user-1", {
      name: "备用",
      provider: "fake",
      model: "fake-model",
    });
    await service.delete("user-1", second.id);
    const configs = await service.list("user-1");
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatchObject({ id: first.id, isActive: true });
  });

  it("does not let a user touch another user's configs", async () => {
    const { service } = createService();
    const created = await service.create("user-1", OPENAI_INPUT);
    await expect(service.list("user-2")).resolves.toEqual([]);
    for (const action of [
      () => service.update("user-2", created.id, { name: "劫持" }),
      () => service.delete("user-2", created.id),
      () => service.activate("user-2", created.id),
      () => service.test("user-2", created.id),
    ]) {
      await expect(action()).rejects.toMatchObject({ code: "config_not_found" });
    }
  });
});

describe("LlmProviderConfigService.test", () => {
  it("tests a saved config without persisting changes", async () => {
    const { service, configs, captured } = createService();
    const created = await service.create("user-1", OPENAI_INPUT);
    const before = await configs.listByUser("user-1");
    const result = await service.test("user-1", created.id);
    expect(result).toMatchObject({ ok: true, model: "model-a" });
    expect(captured.at(-1)).toMatchObject({
      provider: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-live-secret-abcd",
    });
    expect(await configs.listByUser("user-1")).toEqual(before);
  });

  it("sanitizes the api key from provider errors", async () => {
    const { service } = createService({ failing: true });
    const created = await service.create("user-1", OPENAI_INPUT);
    const result = await service.test("user-1", created.id);
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain("sk-live-secret-abcd");
    expect(result.message).toContain("***");
  });

  it("revalidates the stored base url before testing", async () => {
    const configs = new InMemoryLlmProviderConfigRepository();
    const permissive = createService({ configs, allowPrivateBaseUrls: true });
    const created = await permissive.service.create("user-1", {
      ...OPENAI_INPUT,
      baseUrl: "https://10.0.0.1/v1",
    });
    const strict = createService({ configs });
    await expect(strict.service.test("user-1", created.id)).rejects.toMatchObject({
      code: "invalid_settings",
    });
  });
});
