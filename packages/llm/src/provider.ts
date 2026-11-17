import { createHash } from "node:crypto";
import { LlmError } from "@secho/contracts";
import type { LlmProvider } from "@secho/contracts";
import type { LlmConfig } from "@secho/config";
import { OpenAICompatibleProvider } from "companion-core";
import { FakeLlmProvider } from "./fake-provider.ts";

const OPENCODE_GO_BASE_URL = "https://opencode.ai/inference/go/openai/v1";

function opencodeSessionId(sessionKey: string): string {
  const digest = createHash("sha256").update(sessionKey).digest("hex").slice(0, 24);
  return `ses_secho_${digest}`;
}

function withRequestHeaders(
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
): typeof fetch {
  return async (input, init) => {
    const merged = new Headers(init?.headers);
    for (const [name, value] of Object.entries(headers)) merged.set(name, value);
    return fetchImpl(input, { ...init, headers: merged });
  };
}

function withoutRedirects(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => fetchImpl(input, { ...init, redirect: "error" });
}

export function createLlmProvider(
  config: LlmConfig,
  sessionKey?: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): LlmProvider {
  if (config.provider === "fake") return new FakeLlmProvider();
  const baseUrl =
    config.baseUrl ?? (config.provider === "opencode-go" ? OPENCODE_GO_BASE_URL : null);
  if (baseUrl === null) throw new LlmError("LLM baseUrl 不能为空", "network");
  const apiKey = config.apiKey ?? (config.provider === "ollama" ? "ollama" : null);
  if (apiKey === null) throw new LlmError("LLM apiKey 不能为空", "network");
  if (config.provider === "opencode-go") {
    return new OpenAICompatibleProvider({
      baseUrl,
      apiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
      fetch: withoutRedirects(
        withRequestHeaders(fetchImpl, {
          "x-opencode-session": opencodeSessionId(sessionKey ?? "server-default"),
          "User-Agent": "secho/0.1",
        }),
      ),
    });
  }
  return new OpenAICompatibleProvider({
    baseUrl,
    apiKey,
    model: config.model,
    timeoutMs: config.timeoutMs,
    fetch: withoutRedirects(fetchImpl),
  });
}
