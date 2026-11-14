import { afterEach, describe, expect, it, vi } from "vitest";
import type { LlmConfig } from "@chatbot/config";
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
    expect(headers.get("authorization")).toBe("Bearer ollama");
  });
});
