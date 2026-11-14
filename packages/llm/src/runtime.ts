import type { LlmProvider } from "@secho/contracts";
import type { LlmConfig } from "@secho/config";
import {
  LlmSettingsService,
  createSecretCipher,
  type Clock,
  type IdGenerator,
  type LlmProviderSettingsRepository,
} from "@secho/core";
import { createLlmProvider } from "./provider.ts";

export interface LlmSettingsRuntimeInput {
  llm: LlmConfig;
  appEncryptionKey: string | null;
  betterAuthSecret: string;
  settings: LlmProviderSettingsRepository;
  ids: IdGenerator;
  clock: Clock;
}

export function createLlmSettingsRuntime(input: LlmSettingsRuntimeInput): LlmSettingsService {
  const cipher = createSecretCipher(input.appEncryptionKey ?? input.betterAuthSecret);
  const fallbackProvider: LlmProvider = createLlmProvider(input.llm);
  return new LlmSettingsService({
    settings: input.settings,
    cipher,
    ids: input.ids,
    clock: input.clock,
    providerBuilder: (value) =>
      createLlmProvider({
        provider: value.provider,
        baseUrl: value.baseUrl,
        apiKey: value.apiKey,
        model: value.model,
        timeoutMs: input.llm.timeoutMs,
        contextWindow: input.llm.contextWindow,
        reservedOutput: input.llm.reservedOutput,
        maxOutputTokens: input.llm.maxOutputTokens,
        temperature: input.llm.temperature,
      }),
    fallbackProvider,
    fallbackConfig: {
      provider: input.llm.provider,
      baseUrl: input.llm.baseUrl,
      model: input.llm.model,
      hasApiKey: input.llm.apiKey !== null,
    },
  });
}
