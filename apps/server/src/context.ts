import type { AppConfig } from "@secho/config";
import type { AttributeCatalogDto, LlmProvider } from "@secho/contracts";
import type { PromptComposer, Repositories, UnitOfWork } from "@secho/core";
import {
  CharacterService,
  ChatService,
  ConversationService,
  LlmSettingsService,
  PersonaEditService,
  PersonaPreviewService,
  createIdGenerator,
  createSecretCipher,
  createSystemClock,
} from "@secho/core";
import {
  ATTRIBUTE_CATEGORY_LABELS,
  DEFAULT_CATEGORY_BUDGETS,
  curatedAttributes,
  validateAttributeDefinitions,
} from "@secho/attributes";
import { createDatabase, createRepositories, createUnitOfWork } from "@secho/db";
import type { DatabaseHandle } from "@secho/db";
import { ChatPromptComposer, createLlmProvider } from "@secho/llm";
import { createAuth } from "./auth.ts";
import type { Auth } from "./auth.ts";

export interface AppContext {
  config: AppConfig;
  database: DatabaseHandle;
  auth: Auth;
  repositories: Repositories;
  unitOfWork: UnitOfWork;
  llm: LlmProvider;
  composer: PromptComposer;
  services: {
    characters: CharacterService;
    conversations: ConversationService;
    chat: ChatService;
    preview: PersonaPreviewService;
    personaEdit: PersonaEditService;
    llmSettings: LlmSettingsService;
  };
  attributeCatalog: AttributeCatalogDto;
  ping: () => Promise<void>;
  close: () => Promise<void>;
}

export function createAppContext(config: AppConfig): AppContext {
  validateAttributeDefinitions(curatedAttributes);
  const database = createDatabase(config.databaseUrl);
  const repositories = createRepositories(database.db);
  const unitOfWork = createUnitOfWork(database.db);
  const clock = createSystemClock();
  const ids = createIdGenerator();
  const llm = createLlmProvider(config.llm);
  const cipher = createSecretCipher(config.appEncryptionKey ?? config.betterAuthSecret);
  const llmSettings = new LlmSettingsService({
    settings: repositories.llmSettings,
    cipher,
    ids,
    clock,
    providerBuilder: (input) =>
      createLlmProvider({
        provider: input.provider,
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
        model: input.model,
        timeoutMs: config.llm.timeoutMs,
        contextWindow: config.llm.contextWindow,
        reservedOutput: config.llm.reservedOutput,
        maxOutputTokens: config.llm.maxOutputTokens,
        temperature: config.llm.temperature,
      }),
    fallbackProvider: llm,
    fallbackConfig: {
      provider: config.llm.provider,
      baseUrl: config.llm.baseUrl,
      model: config.llm.model,
      hasApiKey: config.llm.apiKey !== null,
    },
  });
  const composer = new ChatPromptComposer();
  const personaEdit = new PersonaEditService({
    characters: repositories.characters,
    llmResolver: llmSettings,
    attributeDefinitions: curatedAttributes,
  });
  const model = {
    model: config.llm.model,
    contextWindow: config.llm.contextWindow,
    reservedOutput: config.llm.reservedOutput,
    maxOutputTokens: config.llm.maxOutputTokens,
    temperature: config.llm.temperature,
  };
  const chat = new ChatService({
    repositories,
    unitOfWork,
    ids,
    clock,
    llmResolver: llmSettings,
    composer,
    model,
    attributeDefinitions: curatedAttributes,
  });
  const preview = new PersonaPreviewService({
    characters: repositories.characters,
    addresses: repositories.addresses,
    composer,
    llmResolver: llmSettings,
    attributeDefinitions: curatedAttributes,
    model,
    clock,
  });
  return {
    config,
    database,
    auth: createAuth(config, database.db),
    repositories,
    unitOfWork,
    llm,
    composer,
    services: {
      characters: new CharacterService({
        characters: repositories.characters,
        addresses: repositories.addresses,
        ids,
        clock,
      }),
      conversations: new ConversationService({
        characters: repositories.characters,
        conversations: repositories.conversations,
        messages: repositories.messages,
        snapshots: repositories.snapshots,
        ids,
        clock,
      }),
      chat,
      preview,
      personaEdit,
      llmSettings,
    },
    attributeCatalog: {
      definitions: curatedAttributes,
      categoryBudgets: DEFAULT_CATEGORY_BUDGETS,
      categoryLabels: ATTRIBUTE_CATEGORY_LABELS,
    },
    ping: async () => {
      await database.pool.query("select 1");
    },
    close: async () => {
      await database.pool.end();
    },
  };
}
