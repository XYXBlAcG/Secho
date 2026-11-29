import type { AppConfig } from "@secho/config";
import type { AttributeCatalogDto, LlmProvider } from "@secho/contracts";
import type { LlmSettingsService, PromptComposer, Repositories, UnitOfWork } from "@secho/core";
import {
  AttachmentService,
  CharacterVisualProfileService,
  ChatToolRegistry,
  MediaGenerationService,
  MediaImageTool,
  MediaMessageService,
  MediaProviderConfigService,
  SearchToolService,
  CharacterService,
  ChatService,
  ConversationService,
  EvalService,
  LlmProviderConfigService,
  MemoryService,
  PersonaEditService,
  PersonaEvolutionService,
  PersonaPreviewService,
  ProactiveFeedbackService,
  ProactivePreferencesService,
  ProfileReviewService,
  RelationshipService,
  TelegramLinkService,
  TelegramSettingsService,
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
import { createTelegramClient } from "@secho/telegram";
import { StickerPreviewService } from "./sticker-preview-service.ts";
import {
  ExaSearchProvider,
  ChatPromptComposer,
  createComfyUiMediaProvider,
  createEmbeddingProvider,
  createLlmProvider,
  createLlmProviderBuilder,
  createLlmSettingsRuntime,
} from "@secho/llm";
import { createMemoryRetriever } from "@secho/memory";
import { SharpImageProcessor } from "./image-processor.ts";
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
    attachments: AttachmentService;
    search: SearchToolService;
    preview: PersonaPreviewService;
    personaEdit: PersonaEditService;
    llmSettings: LlmSettingsService;
    llmProviderConfigs: LlmProviderConfigService;
    mediaProviderConfigs: MediaProviderConfigService;
    characterVisualProfiles: CharacterVisualProfileService;
    mediaGeneration: MediaGenerationService;
    mediaMessages: MediaMessageService;
    telegramSettings: TelegramSettingsService;
    stickerPreviews: StickerPreviewService;
    eval: EvalService;
    telegramLinks: TelegramLinkService;
    memory: MemoryService;
    relationship: RelationshipService;
    personaEvolution: PersonaEvolutionService;
    profileReviews: ProfileReviewService;
    proactivePreferences: ProactivePreferencesService;
    proactiveFeedback: ProactiveFeedbackService;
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
  const cipher = createSecretCipher(config.appEncryptionKey ?? config.betterAuthSecret);
  const llm = createLlmProvider(config.llm);
  const llmSettings = createLlmSettingsRuntime({
    llm: config.llm,
    cipher,
    settings: repositories.llmSettings,
    ids,
    clock,
    allowPrivateBaseUrls: config.llmAllowPrivateBaseUrls,
  });
  const llmProviderConfigs = new LlmProviderConfigService({
    configs: repositories.llmProviderConfigs,
    cipher,
    ids,
    clock,
    providerBuilder: createLlmProviderBuilder(config.llm),
    allowPrivateBaseUrls: config.llmAllowPrivateBaseUrls,
  });
  const imageProcessor = new SharpImageProcessor();
  const mediaImageProvider = createComfyUiMediaProvider();
  const mediaProviderConfigs = new MediaProviderConfigService({
    configs: repositories.mediaProviders,
    cipher,
    ids,
    clock,
    provider: mediaImageProvider,
  });
  const characterVisualProfiles = new CharacterVisualProfileService({
    characters: repositories.characters,
    visualProfiles: repositories.visualProfiles,
    referenceImages: repositories.referenceImages,
    mediaProviders: repositories.mediaProviders,
    processor: imageProcessor,
    ids,
    clock,
  });
  const mediaGeneration = new MediaGenerationService({
    characters: repositories.characters,
    visualProfiles: repositories.visualProfiles,
    mediaProviders: repositories.mediaProviders,
    mediaAssets: repositories.mediaAssets,
    provider: mediaImageProvider,
    cipher,
    processor: imageProcessor,
    ids,
    clock,
  });
  const telegramSettings = new TelegramSettingsService({
    settings: repositories.telegram,
    cipher,
    clock,
  });
  const telegramLinks = new TelegramLinkService({
    telegram: repositories.telegram,
    ids,
    clock,
  });
  const evalService = new EvalService({
    eval: repositories.eval,
    ids,
    clock,
  });
  const stickerPreviews = new StickerPreviewService({
    conversations: repositories.conversations,
    characters: repositories.characters,
    getToken: () => telegramSettings.getToken(),
    clientFactory: (token) => createTelegramClient({ token, proxyUrl: config.telegramProxyUrl }),
    globalPack: config.telegramStickerPack,
    logger: { warn: (context, message) => console.warn(message, context) },
    now: () => Date.now(),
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
  const memory = new MemoryService({
    characters: repositories.characters,
    memory: repositories.memory,
    memoryDerivations: repositories.memoryDerivations,
    profileReviews: repositories.profileReviews,
    clock,
    embeddingProvider,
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
  const traitAdaptations = personaEvolution;
  const profileReviews = new ProfileReviewService({
    characters: repositories.characters,
    profileReviews: repositories.profileReviews,
    clock,
  });
  const composer = new ChatPromptComposer();
  const memoryRetriever = createMemoryRetriever({
    repository: repositories.memory,
    embeddingProvider,
    clock,
  });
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
  const search = new SearchToolService({
    settings: repositories.searchSettings,
    cipher,
    clock,
    provider: new ExaSearchProvider(),
  });
  const mediaImageTool = new MediaImageTool({
    mediaGeneration,
    mediaProviders: repositories.mediaProviders,
  });
  const chatTools = new ChatToolRegistry([search, mediaImageTool]);
  const mediaMessages = new MediaMessageService({
    mediaGeneration,
    characters: repositories.characters,
    conversations: repositories.conversations,
    messages: repositories.messages,
    mediaAssets: repositories.mediaAssets,
    unitOfWork,
    llmResolver: llmSettings,
    ids,
    clock,
  });
  const attachments = new AttachmentService({
    repositories,
    unitOfWork,
    processor: imageProcessor,
    ids,
    clock,
  });
  const chat = new ChatService({
    chatTools,
    repositories,
    unitOfWork,
    ids,
    clock,
    llmResolver: llmSettings,
    composer,
    model,
    attributeDefinitions: curatedAttributes,
    memoryRetriever,
    traitAdaptations,
    dialoguePolicyMode: "direct",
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
        lore: repositories.lore,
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
      attachments,
      search,
      preview,
      personaEdit,
      llmSettings,
      llmProviderConfigs,
      mediaProviderConfigs,
      characterVisualProfiles,
      mediaGeneration,
      mediaMessages,
      telegramSettings,
      stickerPreviews,
      eval: evalService,
      telegramLinks,
      memory,
      relationship,
      personaEvolution,
      profileReviews,
      proactivePreferences: new ProactivePreferencesService({
        characters: repositories.characters,
        proactivePreferences: repositories.proactivePreferences,
        clock,
      }),
      proactiveFeedback: new ProactiveFeedbackService({
        characters: repositories.characters,
        conversations: repositories.conversations,
        messages: repositories.messages,
        proactiveTriggers: repositories.proactiveTriggers,
        proactiveFeedback: repositories.proactiveFeedback,
        ids,
        clock,
      }),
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
