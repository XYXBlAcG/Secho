import { afterEach, describe, expect, it, vi } from "vitest";
import type { LlmConfig } from "@secho/config";
import { OpenAICompatibleProvider } from "companion-core";
import { FakeLlmProvider } from "./fake-provider.ts";
import { createLlmProvider } from "./provider.ts";

function createConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return {
    provider: overrides.provider ?? "fake",
    baseUrl: overrides.baseUrl ?? null,
    apiKey: overrides.apiKey ?? null,
    model: overrides.model ?? "demo-model",
    timeoutMs: overrides.timeoutMs ?? 30000,
    contextWindow: overrides.contextWindow ?? 32768,
    reservedOutput: overrides.reservedOutput ?? 1024,
    maxOutputTokens: overrides.maxOutputTokens ?? 600,
    temperature: overrides.temperature ?? 0.9,
  };
}

describe("createLlmProvider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates a fake provider that can stream", () => {
    const provider = createLlmProvider(createConfig());

    expect(provider).toBeInstanceOf(FakeLlmProvider);
    expect(typeof provider.streamText).toBe("function");
  });

  it("creates an OpenAI-compatible provider", () => {
    const provider = createLlmProvider(
      createConfig({
        provider: "openai-compatible",
        baseUrl: "https://api.example.com/v1",
        apiKey: "test-key",
      }),
    );

    expect(provider).toBeInstanceOf(OpenAICompatibleProvider);
  });

  it("defaults the ollama api key when none is configured", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit): Promise<Response> => {
      requests.push({ url, init });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "你好" } }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const provider = createLlmProvider(
      createConfig({
        provider: "ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
      }),
    );
    const result = await provider.generateText({ messages: [{ role: "user", content: "hi" }] });
    const headers = new Headers(requests[0]?.init.headers);

    expect(result.text).toBe("你好");
    expect(requests[0]?.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(requests[0]?.init.redirect).toBe("error");
    expect(headers.get("authorization")).toBe("Bearer ollama");
  });

  it("injects the opencode-go session header and a stable per-session id", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit): Promise<Response> => {
      requests.push({ url, init });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "ok" } }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const config = createConfig({
      provider: "opencode-go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      apiKey: "oc_sk_test",
      model: "deepseek-v4.1-flash",
    });

    const first = createLlmProvider(config, "conversation-a");
    await first.generateText({ messages: [{ role: "user", content: "hi" }] });
    const second = createLlmProvider(config, "conversation-b");
    await second.generateText({ messages: [{ role: "user", content: "hi" }] });
    const firstHeaders = new Headers(requests[0]?.init.headers);
    const secondHeaders = new Headers(requests[1]?.init.headers);

    expect(requests[0]?.url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(requests[0]?.init.redirect).toBe("error");
    expect(firstHeaders.get("authorization")).toBe("Bearer oc_sk_test");
    expect(firstHeaders.get("user-agent")).toBe("secho/0.1");
    expect(firstHeaders.get("x-opencode-session")).toMatch(/^ses_secho_[0-9a-f]{24}$/);
    expect(firstHeaders.get("x-opencode-session")).not.toBe(
      secondHeaders.get("x-opencode-session"),
    );
  });

  it("falls back to the opencode-go base url when none is configured", () => {
    const provider = createLlmProvider(
      createConfig({ provider: "opencode-go", apiKey: "oc_sk_test" }),
      "conversation-a",
    );
    expect(provider).toBeInstanceOf(OpenAICompatibleProvider);
  });
});

describe("provider transport injection", () => {
  it("uses the supplied transport with the real OpenCode headers and request model", async () => {
    const transport = vi.fn(async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (typeof init?.body !== "string") throw new Error("缺少JSON请求体");
      expect(JSON.parse(init.body)).toMatchObject({
        model: "deepseek-v4.1-flash",
        max_tokens: 300,
      });
      expect(new Headers(init?.headers).get("x-opencode-session")).toMatch(/^ses_secho_/);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "你好。" } }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        }),
      );
    });
    const provider = createLlmProvider(
      createConfig({ provider: "opencode-go", apiKey: "test", model: "deepseek-v4.1-flash" }),
      "eval",
      transport,
    );
    expect(
      (
        await provider.generateText({
          model: "deepseek-v4.1-flash",
          messages: [{ role: "user", content: "你好" }],
          maxOutputTokens: 300,
        })
      ).usage.totalTokens,
    ).toBe(5);
    expect(transport).toHaveBeenCalledOnce();
  });
});
