import { describe, expect, it } from "vitest";
import { createSecretCipher } from "./crypto.ts";
import { LlmSettingsError } from "./llm-settings-error.ts";
import { MediaProviderConfigService } from "./media-provider-config-service.ts";
import {
  InMemoryMediaProviderConfigRepository,
  StubMediaImageProvider,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const MATERIAL = "0123456789abcdef0123456789abcdef";

const mapping = {
  promptNodeId: "6",
  promptInput: "text",
  negativeNodeId: "7",
  negativeInput: "text",
  seedNodeId: "3",
  seedInput: "seed",
  widthNodeId: "5",
  widthInput: "width",
  heightNodeId: "5",
  heightInput: "height",
};

const workflow = { "3": { class_type: "KSampler", inputs: {} } };

function createFixture() {
  const configs = new InMemoryMediaProviderConfigRepository();
  const provider = new StubMediaImageProvider();
  const clock = createFixedClock();
  const ids = createSequentialIds("config");
  const cipher = createSecretCipher(MATERIAL);
  const service = new MediaProviderConfigService({ configs, cipher, ids, clock, provider });
  return { configs, provider, clock, ids, cipher, service };
}

function createInput(patch: Record<string, unknown> = {}) {
  return {
    name: "家用 ComfyUI",
    baseUrl: "http://192.168.1.50:8188/",
    apiKey: "comfy-token-9999",
    workflow,
    mapping,
    ...patch,
  };
}

describe("MediaProviderConfigService", () => {
  it("creates the first provider as active, normalizes the base url and encrypts the key", async () => {
    const { configs, service } = createFixture();
    const created = await service.create("user-1", createInput());
    expect(created).toMatchObject({
      name: "家用 ComfyUI",
      kind: "comfyui",
      baseUrl: "http://192.168.1.50:8188",
      hasApiKey: true,
      apiKeyHint: "…9999",
      isActive: true,
      workflow,
      mapping,
    });
    const stored = configs.items[0];
    expect(stored?.apiKeyCiphertext).not.toContain("comfy-token-9999");
    expect(stored?.apiKeyCiphertext?.startsWith("v1.")).toBe(true);
    expect(await service.list("user-1")).toHaveLength(1);
  });

  it("keeps later providers inactive and allows listing per owner", async () => {
    const { service } = createFixture();
    const first = await service.create("user-1", createInput());
    const second = await service.create("user-1", createInput({ name: "备用", apiKey: undefined }));
    expect(first.isActive).toBe(true);
    expect(second.isActive).toBe(false);
    expect(second.hasApiKey).toBe(false);
    expect(await service.list("user-1")).toHaveLength(2);
    expect(await service.list("user-2")).toEqual([]);
  });

  it("rejects duplicate names and invalid base urls", async () => {
    const { service } = createFixture();
    await service.create("user-1", createInput());
    await expect(service.create("user-1", createInput())).rejects.toMatchObject({
      code: "name_conflict",
    });
    await expect(
      service.create("user-1", createInput({ name: "ftp", baseUrl: "ftp://comfy.local" })),
    ).rejects.toMatchObject({ code: "invalid_settings" });
    await expect(
      service.create("user-1", createInput({ name: "bad", baseUrl: "not a url" })),
    ).rejects.toMatchObject({ code: "invalid_settings" });
  });

  it("rejects empty workflow objects", async () => {
    const { service } = createFixture();
    await expect(service.create("user-1", createInput({ workflow: {} }))).rejects.toBeInstanceOf(
      LlmSettingsError,
    );
  });

  it("keeps the key by default, replaces it, and clears it with null", async () => {
    const { service } = createFixture();
    const created = await service.create("user-1", createInput());
    const kept = await service.update("user-1", created.id, { name: "改名" });
    expect(kept).toMatchObject({ name: "改名", hasApiKey: true, apiKeyHint: "…9999" });
    const replaced = await service.update("user-1", created.id, { apiKey: "next-token-0001" });
    expect(replaced).toMatchObject({ hasApiKey: true, apiKeyHint: "…0001" });
    const cleared = await service.update("user-1", created.id, { apiKey: null });
    expect(cleared).toMatchObject({ hasApiKey: false, apiKeyHint: null });
  });

  it("updates workflow, mapping and base url", async () => {
    const { service } = createFixture();
    const created = await service.create("user-1", createInput());
    const nextWorkflow = { "10": { class_type: "SaveImage", inputs: {} } };
    const updated = await service.update("user-1", created.id, {
      baseUrl: "https://comfy.example.com",
      workflow: nextWorkflow,
      mapping: { ...mapping, promptNodeId: "10" },
    });
    expect(updated).toMatchObject({
      baseUrl: "https://comfy.example.com",
      workflow: nextWorkflow,
      mapping: { promptNodeId: "10" },
    });
  });

  it("rejects renaming to an existing name", async () => {
    const { service } = createFixture();
    await service.create("user-1", createInput());
    const second = await service.create("user-1", createInput({ name: "备用" }));
    await expect(
      service.update("user-1", second.id, { name: "家用 ComfyUI" }),
    ).rejects.toMatchObject({ code: "name_conflict" });
  });

  it("keeps a single active provider when activating", async () => {
    const { service } = createFixture();
    const first = await service.create("user-1", createInput());
    const second = await service.create("user-1", createInput({ name: "备用" }));
    const activated = await service.activate("user-1", second.id);
    expect(activated.isActive).toBe(true);
    const listed = await service.list("user-1");
    expect(listed.filter((item) => item.isActive).map((item) => item.id)).toEqual([second.id]);
    expect(listed.find((item) => item.id === first.id)?.isActive).toBe(false);
  });

  it("falls back to the most recently updated provider after deleting the active one", async () => {
    const { service, clock } = createFixture();
    const first = await service.create("user-1", createInput());
    clock.advance(1000);
    const second = await service.create("user-1", createInput({ name: "备用" }));
    await service.delete("user-1", first.id);
    const listed = await service.list("user-1");
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: second.id, isActive: true });
  });

  it("keeps the active provider when deleting an inactive one", async () => {
    const { service } = createFixture();
    const first = await service.create("user-1", createInput());
    const second = await service.create("user-1", createInput({ name: "备用" }));
    await service.delete("user-1", second.id);
    expect((await service.list("user-1"))[0]).toMatchObject({ id: first.id, isActive: true });
  });

  it("tests a provider with the decrypted api key", async () => {
    const { provider, service } = createFixture();
    const created = await service.create("user-1", createInput());
    await expect(service.test("user-1", created.id)).resolves.toMatchObject({ ok: true });
    expect(provider.testInputs[0]).toEqual({
      baseUrl: "http://192.168.1.50:8188",
      apiKey: "comfy-token-9999",
    });
  });

  it("passes test failures through", async () => {
    const { configs, cipher, ids, clock } = createFixture();
    const failing = new MediaProviderConfigService({
      configs,
      cipher,
      ids,
      clock,
      provider: new StubMediaImageProvider({
        testResult: { ok: false, message: "无法连接 ComfyUI" },
      }),
    });
    const created = await failing.create("user-1", createInput({ apiKey: undefined }));
    expect(created.hasApiKey).toBe(false);
    await expect(failing.test("user-1", created.id)).resolves.toMatchObject({
      ok: false,
      message: "无法连接 ComfyUI",
    });
  });

  it("hides providers owned by other users", async () => {
    const { service } = createFixture();
    const created = await service.create("user-1", createInput());
    for (const action of [
      () => service.update("user-2", created.id, { name: "劫持" }),
      () => service.activate("user-2", created.id),
      () => service.delete("user-2", created.id),
      () => service.test("user-2", created.id),
    ]) {
      await expect(action()).rejects.toMatchObject({ code: "config_not_found" });
    }
  });
});
