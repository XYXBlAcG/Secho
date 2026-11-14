import type { AppConfig } from "@secho/config";
import { createIdGenerator, createSystemClock } from "@secho/core";
import type { OutboxRepository, Repositories } from "@secho/core";
import { createDatabase, createRepositories } from "@secho/db";
import type { DatabaseHandle } from "@secho/db";
import { createEmbeddingProvider, createLlmSettingsRuntime } from "@secho/llm";
import { MemoryExtractionService } from "@secho/memory";
import type { LlmSettingsService } from "@secho/core";

export interface WorkerDependencies {
  database: DatabaseHandle;
  repositories: Repositories;
  outbox: OutboxRepository;
  llmSettings: LlmSettingsService;
  extraction: MemoryExtractionService;
  close: () => Promise<void>;
}

export function createWorkerDependencies(config: AppConfig): WorkerDependencies {
  const database = createDatabase(config.databaseUrl);
  const repositories = createRepositories(database.db);
  const ids = createIdGenerator();
  const clock = createSystemClock();
  const llmSettings = createLlmSettingsRuntime({
    llm: config.llm,
    appEncryptionKey: config.appEncryptionKey,
    betterAuthSecret: config.betterAuthSecret,
    settings: repositories.llmSettings,
    ids,
    clock,
  });
  const embeddingProvider =
    config.embedding === null
      ? null
      : createEmbeddingProvider({
          baseUrl: config.embedding.baseUrl,
          apiKey: config.embedding.apiKey,
          model: config.embedding.model,
          dimensions: config.embedding.dimensions,
          timeoutMs: config.llm.timeoutMs,
        });
  const extraction = new MemoryExtractionService({
    repositories,
    llmResolver: llmSettings,
    embeddingProvider,
    ids,
    clock,
  });
  return {
    database,
    repositories,
    outbox: repositories.outbox,
    llmSettings,
    extraction,
    close: async () => {
      await database.pool.end();
    },
  };
}
