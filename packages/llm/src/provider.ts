import { LlmError } from "@chatbot/contracts";
import type { LlmProvider } from "@chatbot/contracts";
import type { LlmConfig } from "@chatbot/config";
import { OpenAICompatibleProvider } from "companion-core";
import { FakeLlmProvider } from "./fake-provider.ts";

export function createLlmProvider(config: LlmConfig): LlmProvider {
  if (config.provider === "fake") return new FakeLlmProvider();
  if (config.baseUrl === null) throw new LlmError("LLM baseUrl 不能为空", "network");
  const apiKey = config.apiKey ?? (config.provider === "ollama" ? "ollama" : null);
  if (apiKey === null) throw new LlmError("LLM apiKey 不能为空", "network");
  return new OpenAICompatibleProvider({
    baseUrl: config.baseUrl,
    apiKey,
    model: config.model,
    timeoutMs: config.timeoutMs,
  });
}
