import type { LlmProvider } from "@secho/contracts";
import type { LlmConfig } from "@secho/config";
import {
  LlmSettingsService,
  type Clock,
  type IdGenerator,
  type LlmProviderBuilder,
  type LlmProviderSettingsRepository,
  type SecretCipher,
} from "@secho/core";
import { createLlmProvider } from "./provider.ts";

export interface LlmSettingsRuntimeInput {
  llm: LlmConfig;
  cipher: SecretCipher;
  settings: LlmProviderSettingsRepository;
  ids: IdGenerator;
  clock: Clock;
  allowPrivateBaseUrls: boolean;
}

export function createLlmProviderBuilder(llm: LlmConfig): LlmProviderBuilder {
  return (value) =>
    createLlmProvider(
      {
        provider: value.provider,
        baseUrl: value.baseUrl,
        apiKey: value.apiKey,
        model: value.model,
        timeoutMs: llm.timeoutMs,
        contextWindow: llm.contextWindow,
        reservedOutput: llm.reservedOutput,
        maxOutputTokens: llm.maxOutputTokens,
        temperature: llm.temperature,
      },
      value.sessionKey,
    );
}

export function createLlmSettingsRuntime(input: LlmSettingsRuntimeInput): LlmSettingsService {
  const fallbackProvider: LlmProvider = createLlmProvider(input.llm);
  return new LlmSettingsService({
    settings: input.settings,
    cipher: input.cipher,
    ids: input.ids,
    clock: input.clock,
    providerBuilder: createLlmProviderBuilder(input.llm),
    fallbackProvider,
    fallbackConfig: {
      provider: input.llm.provider,
      baseUrl: input.llm.baseUrl,
      model: input.llm.model,
      hasApiKey: input.llm.apiKey !== null,
    },
    allowPrivateBaseUrls: input.allowPrivateBaseUrls,
  });
}
