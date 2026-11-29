import type {
  RoleState,
  ComfyMapping,
  ImageAttachmentDto,
  GeneratedImageDto,
  GenerationTrace,
  LlmTool,
  LlmToolCall,
  WebSource,
  AttributeDefinition,
  AttributePlan,
  ChatChannel,
  ChatMode,
  ConversationMode,
  DialoguePolicy,
  DialoguePolicyMode,
  LlmProvider,
  MemoryRealm,
  ProactiveTriggerStatus,
  PromptPlan,
} from "@secho/contracts";
import type {
  ChatTurn,
  EvalCase,
  EvalRating,
  EvalRun,
  EvalSample,
  ImageAttachment,
  CharacterReferenceImage,
  CharacterVisualProfile,
  MediaAsset,
  MediaProviderConfig,
  ProcessedImage,
  SearchSettings,
  CharacterRecord,
  CharacterVersion,
  CharacterVersionSnapshot,
  Conversation,
  ConversationWithLastMessage,
  RecentlyActiveConversation,
  LlmProviderConfig,
  LlmProviderSettingsRecord,
  LoreEntry,
  Memory,
  MemoryDerivation,
  MemoryDraft,
  MemoryExtractionRun,
  Message,
  OutboxEvent,
  ProactiveFeedback,
  ProactivePreferences,
  ProactiveRecentRating,
  ProactiveTrigger,
  ProfileReview,
  PromptSnapshot,
  RelationshipState,
  TelegramBindCode,
  TelegramBotSettingsRecord,
  TelegramLink,
  TelegramOutboundMessage,
  TraitEvidence,
  TraitUpdate,
  UsageEvent,
  UserCharacterAddress,
} from "./entities.ts";

export interface CreateCharacterRecord extends CharacterVersionSnapshot {
  id: string;
  ownerId: string;
  name: string;
  nickname: string | null;
  personaFrozen: boolean;
  versionId: string;
  createdAt: Date;
}

export interface AddCharacterVersionRecord extends CharacterVersionSnapshot {
  characterId: string;
  versionId: string;
  createdBy: string;
  createdAt: Date;
}

export interface CharacterRepository {
  deleteOwned(ownerId: string, characterId: string): Promise<boolean>;
  createWithVersion(input: CreateCharacterRecord): Promise<CharacterRecord>;
  addVersion(input: AddCharacterVersionRecord): Promise<CharacterRecord>;
  activateVersion(characterId: string, versionId: string): Promise<CharacterRecord>;
  findById(id: string): Promise<CharacterRecord | null>;
  findVersion(versionId: string): Promise<CharacterVersion | null>;
  listVersions(characterId: string): Promise<CharacterVersion[]>;
  listByOwner(ownerId: string): Promise<CharacterRecord[]>;
  setPersonaFrozen(
    ownerId: string,
    characterId: string,
    frozen: boolean,
  ): Promise<CharacterRecord | null>;
}

export interface CreateConversationRecord {
  id: string;
  ownerId: string;
  characterId: string;
  characterVersionId: string;
  mode: ConversationMode;
  title: string | null;
  createdAt: Date;
}

export interface ConversationRepository {
  lock(id: string): Promise<Conversation | null>;
  create(input: CreateConversationRecord): Promise<Conversation>;
  findById(id: string): Promise<Conversation | null>;
  listByOwnerWithPreview(ownerId: string): Promise<ConversationWithLastMessage[]>;
  listRecentlyActive(limit: number, mode?: ChatMode): Promise<RecentlyActiveConversation[]>;
  setActiveLeaf(conversationId: string, messageId: string): Promise<void>;
  setMemoryCursor(conversationId: string, messageId: string | null): Promise<void>;
}

export interface MessageRepository {
  findByInputKey(inputKey: string): Promise<Message | null>;
  setRoleState(messageId: string, state: RoleState): Promise<void>;
  insert(message: Message): Promise<void>;
  linkMedia(messageId: string, assetIds: readonly string[]): Promise<void>;
  findById(id: string): Promise<Message | null>;
  listPathTo(messageId: string | null): Promise<Message[]>;
  listSiblings(conversationId: string, parentId: string | null): Promise<Message[]>;
}

export interface PromptSnapshotRepository {
  setTrace(id: string, trace: GenerationTrace[]): Promise<void>;
  setPolicy(id: string, policy: DialoguePolicy | null): Promise<void>;
  insert(snapshot: PromptSnapshot): Promise<void>;
  findById(id: string): Promise<PromptSnapshot | null>;
}

export interface UsageRepository {
  insert(event: UsageEvent): Promise<void>;
}

export interface UserCharacterAddressRepository {
  findByUserAndCharacter(userId: string, characterId: string): Promise<UserCharacterAddress | null>;
  upsert(record: UserCharacterAddress): Promise<UserCharacterAddress>;
  delete(userId: string, characterId: string): Promise<void>;
}

export interface LoreEntryRepository {
  listByCharacterVersion(characterVersionId: string): Promise<LoreEntry[]>;
}

export interface MemoryQuery {
  userId: string;
  characterId: string;
  realms?: ReadonlyArray<MemoryRealm>;
  statuses?: ReadonlyArray<Memory["status"]>;
  kinds?: ReadonlyArray<Memory["kind"]>;
  visibleInConversationId?: string;
  limit?: number;
}

export interface RelationshipRepository {
  find(userId: string, characterId: string): Promise<RelationshipState | null>;
  upsert(state: RelationshipState): Promise<RelationshipState>;
}

export interface TraitRepository {
  appendEvidence(evidence: TraitEvidence): Promise<void>;
  appendUpdates(updates: TraitUpdate[]): Promise<void>;
  aggregateDeltas(userId: string, characterId: string): Promise<Record<string, number>>;
  listEvidence(userId: string, characterId: string, limit: number): Promise<TraitEvidence[]>;
  listUpdates(userId: string, characterId: string, limit: number): Promise<TraitUpdate[]>;
  findUpdate(updateId: string): Promise<TraitUpdate | null>;
  listPairs(): Promise<Array<{ userId: string; characterId: string }>>;
}

export interface ProfileReviewRepository {
  insert(review: ProfileReview): Promise<ProfileReview>;
  findById(reviewId: string): Promise<ProfileReview | null>;
  listPending(userId: string, characterId: string): Promise<ProfileReview[]>;
  updateStatus(
    reviewId: string,
    status: ProfileReview["status"],
    reviewedAt: Date,
  ): Promise<ProfileReview>;
  markInvalidatedByMemoryIds(memoryIds: string[], at: Date): Promise<number>;
}

export interface MemoryDerivationRepository {
  insertMany(derivations: MemoryDerivation[]): Promise<void>;
  listDerivedIds(sourceMemoryId: string): Promise<string[]>;
  listDescendantDerivedIds(sourceMemoryId: string): Promise<string[]>;
}

export interface TraitAdaptationProjector {
  offsets(userId: string, characterId: string): Promise<Record<string, number>>;
}

export interface MemoryUpdatePatch {
  content?: string;
  importance?: number;
  status?: Memory["status"];
  realm?: MemoryRealm;
  dedupeKey?: string;
  embedding?: number[] | null;
}

export interface MemoryExtractionRunRepository {
  insert(run: MemoryExtractionRun): Promise<MemoryExtractionRun>;
  findById(runId: string): Promise<MemoryExtractionRun | null>;
  findPendingByConversation(conversationId: string): Promise<MemoryExtractionRun[]>;
  markApplied(runId: string, appliedAt: Date): Promise<MemoryExtractionRun | null>;
  incrementAttempts(runId: string): Promise<void>;
}

export interface MemoryRepository {
  insert(memory: MemoryDraft): Promise<Memory>;
  findById(memoryId: string): Promise<Memory | null>;
  findByDedupeKey(
    userId: string,
    characterId: string,
    realm: MemoryRealm,
    dedupeKey: string,
  ): Promise<Memory | null>;
  list(query: MemoryQuery): Promise<Memory[]>;
  update(memoryId: string, patch: MemoryUpdatePatch, updatedAt: Date): Promise<Memory>;
  touchAccessed(memoryIds: string[], at: Date): Promise<void>;
}

export interface OutboxRepository {
  insert(event: {
    id: string;
    type: string;
    payload: Record<string, unknown>;
    createdAt: Date;
  }): Promise<void>;
  listPending(limit: number): Promise<OutboxEvent[]>;
  markDispatched(ids: string[], at: Date): Promise<void>;
}

export interface EmbeddingProvider {
  dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

export interface MemoryRetrievalInput {
  userId: string;
  characterId: string;
  conversationId: string;
  realm: MemoryRealm;
  query: string;
  limit?: number;
  relationshipFit?: number;
}

export interface MemoryRetriever {
  retrieve(input: MemoryRetrievalInput): Promise<Memory[]>;
}

export interface LlmProviderConfigRepository {
  listByUser(userId: string): Promise<LlmProviderConfig[]>;
  findById(id: string): Promise<LlmProviderConfig | null>;
  findActiveByUser(userId: string): Promise<LlmProviderConfig | null>;
  create(config: LlmProviderConfig): Promise<LlmProviderConfig>;
  update(config: LlmProviderConfig): Promise<LlmProviderConfig>;
  delete(id: string): Promise<void>;
  deleteAllByUser(userId: string): Promise<void>;
  activate(userId: string, id: string): Promise<LlmProviderConfig | null>;
}

export interface LlmProviderSettingsRepository {
  findByUserId(userId: string): Promise<LlmProviderSettingsRecord | null>;
  upsert(record: LlmProviderSettingsRecord): Promise<LlmProviderSettingsRecord>;
  deleteByUserId(userId: string): Promise<void>;
}

export interface RedeemBindCodeInput {
  code: string;
  link: TelegramLink;
  now: Date;
}

export interface TelegramRepository {
  findSettings(): Promise<TelegramBotSettingsRecord | null>;
  upsertSettings(record: TelegramBotSettingsRecord): Promise<TelegramBotSettingsRecord>;
  deleteSettings(): Promise<void>;
  findLinkByChatId(chatId: string): Promise<TelegramLink | null>;
  setActiveConversation(
    linkId: string,
    conversationId: string | null,
  ): Promise<TelegramLink | null>;
  listLinksByUser(userId: string): Promise<TelegramLink[]>;
  findActiveBindCode(userId: string, now: Date): Promise<TelegramBindCode | null>;
  findBindCode(code: string): Promise<TelegramBindCode | null>;
  createBindCode(record: TelegramBindCode): Promise<boolean>;
  redeemBindCode(input: RedeemBindCodeInput): Promise<TelegramLink | null>;
  revokeLink(userId: string, linkId: string, revokedAt: Date): Promise<TelegramLink | null>;
}

export interface TelegramGatewayRepository {
  claimUpdate(updateId: number, chatId: string): Promise<boolean>;
  getOffset(): Promise<number | null>;
  saveOffset(offset: number): Promise<void>;
  enqueueOutbound(message: TelegramOutboundMessage): Promise<void>;
  enqueueOutboundBatch(messages: readonly TelegramOutboundMessage[]): Promise<void>;
  listPendingOutbound(limit: number, now: Date): Promise<TelegramOutboundMessage[]>;
  nextPendingOutboundAt(): Promise<Date | null>;
  markOutboundSent(id: string, sentAt: Date): Promise<void>;
  markOutboundFailed(
    id: string,
    attempts: number,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<void>;
  markOutboundDead(id: string, attempts: number, lastError: string): Promise<void>;
}

export interface ProactivePreferencesRepository {
  find(userId: string, characterId: string): Promise<ProactivePreferences | null>;
  upsert(preferences: ProactivePreferences): Promise<ProactivePreferences>;
}

export interface ProactiveTriggerRepository {
  insert(trigger: ProactiveTrigger): Promise<ProactiveTrigger>;
  findById(triggerId: string): Promise<ProactiveTrigger | null>;
  listByCharacter(userId: string, characterId: string, limit: number): Promise<ProactiveTrigger[]>;
  countSentSince(userId: string, characterId: string, since: Date): Promise<number>;
  lastSentAt(userId: string, characterId: string): Promise<Date | null>;
  markStatus(
    triggerId: string,
    status: ProactiveTriggerStatus,
    at: Date,
  ): Promise<ProactiveTrigger | null>;
  updateMessageId(triggerId: string, messageId: string): Promise<ProactiveTrigger | null>;
}

export interface ProactiveFeedbackRepository {
  insert(feedback: ProactiveFeedback): Promise<ProactiveFeedback>;
  findByMessage(userId: string, messageId: string): Promise<ProactiveFeedback | null>;
  listByTrigger(triggerId: string): Promise<ProactiveFeedback[]>;
  listRecentRatings(
    userId: string,
    characterId: string,
    since: Date,
  ): Promise<ProactiveRecentRating[]>;
}

export interface ChatTurnRepository {
  find(conversationId: string): Promise<ChatTurn | null>;
  save(turn: ChatTurn): Promise<void>;
  listDue(now: Date, limit: number): Promise<ChatTurn[]>;
}

export interface EvalRepository {
  createRun(run: EvalRun): Promise<EvalRun>;
  findRun(runId: string): Promise<EvalRun | null>;
  findRunBySourceHash(ownerId: string, sourceHash: string): Promise<EvalRun | null>;
  listRuns(ownerId: string): Promise<EvalRun[]>;
  closeRun(runId: string): Promise<EvalRun | null>;
  insertCase(record: EvalCase): Promise<EvalCase>;
  findCase(caseId: string): Promise<EvalCase | null>;
  findCaseByKey(runId: string, caseKey: string): Promise<EvalCase | null>;
  listCases(runId: string): Promise<EvalCase[]>;
  insertSamples(samples: readonly EvalSample[]): Promise<void>;
  listSamples(runId: string): Promise<EvalSample[]>;
  listCaseSamples(caseId: string): Promise<EvalSample[]>;
  findActiveRating(caseId: string, reviewerId: string): Promise<EvalRating | null>;
  listRatings(runId: string, reviewerId: string): Promise<EvalRating[]>;
  insertRating(rating: EvalRating): Promise<EvalRating>;
  revokeRating(
    ownerId: string,
    runId: string,
    ratingId: string,
    revokedAt: Date,
  ): Promise<EvalRating | null>;
}

export interface MediaProviderConfigRepository {
  listByUser(userId: string): Promise<MediaProviderConfig[]>;
  findById(id: string): Promise<MediaProviderConfig | null>;
  findActiveByUser(userId: string): Promise<MediaProviderConfig | null>;
  create(config: MediaProviderConfig): Promise<MediaProviderConfig>;
  update(config: MediaProviderConfig): Promise<MediaProviderConfig>;
  delete(id: string): Promise<void>;
  activate(userId: string, id: string): Promise<MediaProviderConfig | null>;
}

export interface CharacterVisualProfileRepository {
  find(characterId: string): Promise<CharacterVisualProfile | null>;
  upsert(profile: CharacterVisualProfile): Promise<CharacterVisualProfile>;
}

export interface CharacterReferenceImageRepository {
  list(characterId: string): Promise<CharacterReferenceImage[]>;
  find(characterId: string, imageId: string): Promise<CharacterReferenceImage | null>;
  findBySha(characterId: string, sha256: string): Promise<CharacterReferenceImage | null>;
  insert(image: CharacterReferenceImage): Promise<CharacterReferenceImage>;
  delete(characterId: string, imageId: string): Promise<boolean>;
  maxPosition(characterId: string): Promise<number | null>;
}

export interface MediaAssetRepository {
  insert(asset: MediaAsset): Promise<MediaAsset>;
  findById(id: string): Promise<MediaAsset | null>;
  listByCharacter(ownerId: string, characterId: string): Promise<MediaAsset[]>;
}

export interface MediaImageProviderConnectionInput {
  baseUrl: string;
  apiKey: string | null;
}

export interface MediaImageProviderTestResult {
  ok: boolean;
  message: string;
}

export interface MediaImageGenerationRequest {
  workflow: Record<string, unknown>;
  mapping: ComfyMapping;
  baseUrl: string;
  apiKey: string | null;
  prompt: string;
  negativePrompt: string;
  seed: number;
  width: number;
  height: number;
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}

export interface MediaImageGenerationResult {
  bytes: Uint8Array;
  mediaType: string;
  seed: number;
}

export interface MediaImageProvider {
  testConnection(input: MediaImageProviderConnectionInput): Promise<MediaImageProviderTestResult>;
  generate(input: MediaImageGenerationRequest): Promise<MediaImageGenerationResult>;
}

export interface AttachmentRepository {
  insert(image: ImageAttachment): Promise<void>;
  find(id: string): Promise<ImageAttachment | null>;
  findBySource(conversationId: string, sourceKey: string): Promise<ImageAttachment | null>;
  link(messageId: string, ids: readonly string[]): Promise<void>;
  infosByMessages(ids: readonly string[]): Promise<Map<string, ImageAttachmentDto[]>>;
  deleteExpiredDrafts(before: Date): Promise<number>;
}
export interface ImageProcessor {
  process(data: Uint8Array): Promise<ProcessedImage>;
}
export interface SearchSettingsRepository {
  find(userId: string): Promise<SearchSettings | null>;
  save(settings: SearchSettings): Promise<void>;
}
export interface ChatToolContext {
  conversationId: string;
  characterId: string;
}
export interface ChatToolExecution {
  context: ChatToolContext;
  signal?: AbortSignal;
}
export interface ChatToolOutput {
  text: string;
  sources: WebSource[];
  isError: boolean;
  media?: GeneratedImageDto[];
}
export interface ChatToolProvider {
  definitions(ownerId: string): Promise<LlmTool[]>;
  execute(
    ownerId: string,
    call: LlmToolCall,
    execution: ChatToolExecution,
  ): Promise<ChatToolOutput | null>;
}
export interface ChatTools {
  definitions(ownerId: string): Promise<LlmTool[]>;
  execute(
    ownerId: string,
    call: LlmToolCall,
    execution: ChatToolExecution,
  ): Promise<ChatToolOutput>;
}

export interface Repositories {
  attachments: AttachmentRepository;
  eval: EvalRepository;
  searchSettings: SearchSettingsRepository;
  chatTurns: ChatTurnRepository;
  characters: CharacterRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  snapshots: PromptSnapshotRepository;
  usage: UsageRepository;
  llmSettings: LlmProviderSettingsRepository;
  llmProviderConfigs: LlmProviderConfigRepository;
  mediaProviders: MediaProviderConfigRepository;
  visualProfiles: CharacterVisualProfileRepository;
  referenceImages: CharacterReferenceImageRepository;
  mediaAssets: MediaAssetRepository;
  lore: LoreEntryRepository;
  addresses: UserCharacterAddressRepository;
  memory: MemoryRepository;
  memoryDerivations: MemoryDerivationRepository;
  extractionRuns: MemoryExtractionRunRepository;
  outbox: OutboxRepository;
  relationships: RelationshipRepository;
  traits: TraitRepository;
  profileReviews: ProfileReviewRepository;
  proactivePreferences: ProactivePreferencesRepository;
  proactiveTriggers: ProactiveTriggerRepository;
  proactiveFeedback: ProactiveFeedbackRepository;
  telegram: TelegramRepository;
  telegramGateway: TelegramGatewayRepository;
}

export interface UnitOfWork {
  run<T>(work: (repositories: Repositories) => Promise<T>): Promise<T>;
}

export interface PromptComposeInput {
  currentTime?: Date;
  character: CharacterRecord;
  attributeDefinitions: AttributeDefinition[];
  loreEntries: LoreEntry[];
  userAddress: string | null;
  memories: Memory[];
  relationship: RelationshipState | null;
  attributeAdaptations: Record<string, number>;
  history: Message[];
  currentMessage: Message;
  roleState?: RoleState;
  channel: ChatChannel;
  mode: ChatMode;
  dialoguePolicyMode: DialoguePolicyMode;
  dialoguePolicy?: DialoguePolicy;
  model: string;
  contextWindow: number;
  reservedOutput: number;
}

export interface CompiledPrompt {
  contextMessages: Message[];
  system: string;
  plan: PromptPlan;
  templateVersion: string;
  attributePlan: AttributePlan;
}

export interface PromptComposer {
  compose(input: PromptComposeInput): CompiledPrompt;
}

export interface LlmRuntime {
  provider: LlmProvider;
  model: string;
}

export interface LlmProviderResolver {
  resolve(ownerId: string, sessionKey?: string): Promise<LlmRuntime>;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(): string;
}

export interface ChatModelConfig {
  model: string;
  contextWindow: number;
  reservedOutput: number;
  maxOutputTokens: number;
  temperature: number;
}

export interface ServiceDependencies {
  chatTools: ChatTools;
  repositories: Repositories;
  unitOfWork: UnitOfWork;
  ids: IdGenerator;
  clock: Clock;
  llmResolver: LlmProviderResolver;
  composer: PromptComposer;
  model: ChatModelConfig;
  attributeDefinitions: AttributeDefinition[];
  memoryRetriever: MemoryRetriever;
  traitAdaptations: TraitAdaptationProjector;
  dialoguePolicyMode: DialoguePolicyMode;
}
