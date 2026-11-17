import type { AppConfig } from "@secho/config";
import { createIdGenerator, createSecretCipher, createSystemClock } from "@secho/core";
import type { OutboxRepository, Repositories } from "@secho/core";
import { createDatabase, createRepositories, createUnitOfWork } from "@secho/db";
import type { DatabaseHandle } from "@secho/db";
import { ChatPromptComposer, createEmbeddingProvider, createLlmSettingsRuntime } from "@secho/llm";
import {
  ConversationSummaryService,
  DailyReflectionService,
  MemoryExtractionService,
  ProfileReviewService as ProfileReviewGenerationService,
  createMemoryRetriever,
} from "@secho/memory";
import type { Clock, LlmSettingsService, UnitOfWork } from "@secho/core";
import { PersonaEvolutionService, ProactiveMessageService, RelationshipService } from "@secho/core";
import { curatedAttributes } from "@secho/attributes";

export interface WorkerDependencies {
  database: DatabaseHandle;
  repositories: Repositories;
  unitOfWork: UnitOfWork;
  clock: Clock;
  outbox: OutboxRepository;
  llmSettings: LlmSettingsService;
  extraction: MemoryExtractionService;
  relationship: RelationshipService;
  personaEvolution: PersonaEvolutionService;
  summaries: ConversationSummaryService;
  reflection: DailyReflectionService;
  profileReviews: ProfileReviewGenerationService;
  proactiveMessages: ProactiveMessageService;
  close: () => Promise<void>;
}

export function createWorkerDependencies(config: AppConfig): WorkerDependencies {
  const database = createDatabase(config.databaseUrl);
  const repositories = createRepositories(database.db);
  const unitOfWork = createUnitOfWork(database.db);
  const ids = createIdGenerator();
  const clock = createSystemClock();
  const cipher = createSecretCipher(config.appEncryptionKey ?? config.betterAuthSecret);
  const llmSettings = createLlmSettingsRuntime({
    llm: config.llm,
    cipher,
    settings: repositories.llmSettings,
    ids,
    clock,
    allowPrivateBaseUrls: config.llmAllowPrivateBaseUrls,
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
  const relationship = new RelationshipService({
    characters: repositories.characters,
    relationships: repositories.relationships,
    clock,
  });
  const personaEvolution = new PersonaEvolutionService({
    characters: repositories.characters,
    traits: repositories.traits,
    attributeDefinitions: curatedAttributes,
    clock,
  });
  const summaries = new ConversationSummaryService({
    conversations: repositories.conversations,
    messages: repositories.messages,
    memory: repositories.memory,
    memoryDerivations: repositories.memoryDerivations,
    llmResolver: llmSettings,
    ids,
    clock,
  });
  const reflection = new DailyReflectionService({
    characters: repositories.characters,
    memory: repositories.memory,
    memoryDerivations: repositories.memoryDerivations,
    llmResolver: llmSettings,
    ids,
    clock,
  });
  const profileReviews = new ProfileReviewGenerationService({
    characters: repositories.characters,
    memory: repositories.memory,
    profileReviews: repositories.profileReviews,
    llmResolver: llmSettings,
    ids,
    clock,
  });
  const composer = new ChatPromptComposer();
  const memoryRetriever = createMemoryRetriever({
    repository: repositories.memory,
    embeddingProvider,
    clock,
  });
  const proactiveMessages = new ProactiveMessageService({
    unitOfWork: unitOfWork,
    repositories,
    composer,
    attributeDefinitions: curatedAttributes,
    llmResolver: llmSettings,
    memoryRetriever,
    traitAdaptations: personaEvolution,
    model: {
      model: config.llm.model,
      contextWindow: config.llm.contextWindow,
      reservedOutput: config.llm.reservedOutput,
      maxOutputTokens: config.llm.maxOutputTokens,
      temperature: config.llm.temperature,
    },
    clock,
    ids,
  });
  return {
    database,
    repositories,
    unitOfWork,
    clock,
    outbox: repositories.outbox,
    llmSettings,
    extraction,
    relationship,
    personaEvolution,
    summaries,
    reflection,
    profileReviews,
    proactiveMessages,
    close: async () => {
      await database.pool.end();
    },
  };
}
