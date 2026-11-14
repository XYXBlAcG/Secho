import type { AppConfig } from "@secho/config";
import type { LlmProvider } from "@secho/contracts";
import type { PromptComposer, Repositories, UnitOfWork } from "@secho/core";
import {
  CharacterService,
  ChatService,
  ConversationService,
  createIdGenerator,
  createSystemClock,
} from "@secho/core";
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
  };
  ping: () => Promise<void>;
  close: () => Promise<void>;
}

export function createAppContext(config: AppConfig): AppContext {
  const database = createDatabase(config.databaseUrl);
  const repositories = createRepositories(database.db);
  const unitOfWork = createUnitOfWork(database.db);
  const clock = createSystemClock();
  const ids = createIdGenerator();
  const llm = createLlmProvider(config.llm);
  const composer = new ChatPromptComposer();
  const chat = new ChatService({
    repositories,
    unitOfWork,
    ids,
    clock,
    llm,
    composer,
    model: {
      model: config.llm.model,
      contextWindow: config.llm.contextWindow,
      reservedOutput: config.llm.reservedOutput,
      maxOutputTokens: config.llm.maxOutputTokens,
      temperature: config.llm.temperature,
    },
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
      characters: new CharacterService({ characters: repositories.characters, ids, clock }),
      conversations: new ConversationService({
        characters: repositories.characters,
        conversations: repositories.conversations,
        messages: repositories.messages,
        ids,
        clock,
      }),
      chat,
    },
    ping: async () => {
      await database.pool.query("select 1");
    },
    close: async () => {
      await database.pool.end();
    },
  };
}
