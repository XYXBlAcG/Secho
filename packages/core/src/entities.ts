import type {
  ComfyMapping,
  EvalPreference,
  EvalRatingTag,
  EvalScore,
  RoleState,
  ImageAttachmentDto,
  ImageMediaType,
  GeneratedImageDto,
  WebSource,
  GenerationTrace,
  AttributePlan,
  RelationshipIntent,
  ProfileReviewStatus,
  RelationshipStage,
  TraitSignalKind,
  AttributeWeights,
  CharacterCore,
  CharacterProfile,
  ConversationMode,
  MemoryKind,
  MemoryRealm,
  MemoryScope,
  MemorySensitivity,
  MemoryStatus,
  MemoryExtractionRunStatus,
  ProactiveFeedbackRating,
  ProactiveFrequency,
  ProactiveTriggerKind,
  ProactiveTriggerStatus,
  PromptPlan,
  DialoguePolicy,
  MediaProviderKind,
} from "@secho/contracts";

export type CharacterVisibility = "private" | "public";
export type LlmProviderName = "fake" | "openai-compatible" | "opencode-go" | "ollama";
export type MessageSenderType = "user" | "character" | "system";

export interface CharacterVersionSnapshot {
  core: CharacterCore;
  profile: CharacterProfile | null;
  attributeWeights: AttributeWeights;
  sourceCard: Record<string, unknown>;
  loreEntries: LoreEntryDraft[];
}

export interface CharacterVersion {
  id: string;
  characterId: string;
  version: number;
  core: CharacterCore;
  profile: CharacterProfile | null;
  attributeWeights: AttributeWeights;
  sourceCard: Record<string, unknown>;
  createdAt: Date;
}

export interface CharacterRecord {
  id: string;
  ownerId: string;
  name: string;
  nickname: string | null;
  visibility: CharacterVisibility;
  personaFrozen: boolean;
  currentVersionId: string;
  currentVersion: CharacterVersion;
  createdAt: Date;
}

export interface Conversation {
  id: string;
  ownerId: string;
  characterId: string;
  characterVersionId: string;
  mode: ConversationMode;
  title: string | null;
  activeLeafMessageId: string | null;
  memoryCursorMessageId: string | null;
  createdAt: Date;
}

export interface ConversationLastMessage {
  createdAt: Date;
  preview: string;
}

export interface ConversationWithLastMessage extends Conversation {
  lastMessage: ConversationLastMessage | null;
}

export interface RecentlyActiveConversation {
  ownerId: string;
  characterId: string;
  conversationId: string;
  lastMessageAt: Date | null;
}

export interface CharacterPreset {
  id: string;
  name: string;
  nickname: string | null;
  tags: string[];
  defaultAddress: string | null;
  personaFrozenByDefault: boolean;
  core: CharacterCore;
  profile?: CharacterProfile | null;
  attributeWeights: AttributeWeights;
}

export interface Message {
  id: string;
  conversationId: string;
  parentId: string | null;
  senderType: MessageSenderType;
  senderId: string;
  content: string;
  promptSnapshotId: string | null;
  proactiveTriggerId?: string | null;
  inputKey?: string | null;
  roleState?: RoleState | null;
  stickerIntents?: string[];
  attachments?: ImageAttachmentDto[];
  media?: GeneratedImageDto[];
  sources?: WebSource[];
  createdAt: Date;
}

export type LorePosition = "before_char" | "after_char" | "at_depth";

export interface LoreEntryDraft {
  id: string;
  keys: string[];
  secondaryKeys: string[];
  content: string;
  enabled: boolean;
  constant: boolean;
  selective: boolean;
  insertionOrder: number;
  position: LorePosition;
  caseSensitive: boolean;
  name: string | null;
}

export interface LoreEntry extends LoreEntryDraft {
  characterVersionId: string;
}

export interface PromptTokenCounts {
  prompt: number;
  contextWindow: number;
  reservedOutput: number;
}

export interface PromptSnapshot {
  trace?: GenerationTrace[];
  policy?: DialoguePolicy | null;
  id: string;
  conversationId: string;
  messageId: string | null;
  model: string;
  templateVersion: string;
  plan: PromptPlan;
  attributePlan: AttributePlan | null;
  memoryIds: string[];
  tokenCounts: PromptTokenCounts;
  hash: string;
  createdAt: Date;
}

export interface UsageEvent {
  estimated?: boolean;
  id: string;
  userId: string;
  conversationId: string;
  kind: "chat";
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  createdAt: Date;
}

export interface LlmProviderConfig {
  id: string;
  userId: string;
  name: string;
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  apiKeyCiphertext: string | null;
  apiKeyHint: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface LlmProviderSettingsRecord {
  id: string;
  userId: string;
  provider: LlmProviderName;
  baseUrl: string | null;
  model: string;
  apiKeyCiphertext: string | null;
  apiKeyHint: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserCharacterAddress {
  userId: string;
  characterId: string;
  address: string;
  updatedAt: Date;
}

export interface Memory {
  id: string;
  userId: string;
  characterId: string;
  conversationId: string | null;
  realm: MemoryRealm;
  scope: MemoryScope;
  kind: MemoryKind;
  content: string;
  importance: number;
  confidence: number;
  sensitivity: MemorySensitivity;
  status: MemoryStatus;
  sourceMessageIds: string[];
  extractorVersion: string;
  dedupeKey: string;
  embedding: number[] | null;
  createdAt: Date;
  updatedAt: Date;
  lastAccessedAt: Date | null;
}

export interface MemoryDraft {
  id: string;
  userId: string;
  characterId: string;
  conversationId: string | null;
  realm: MemoryRealm;
  scope: MemoryScope;
  kind: MemoryKind;
  content: string;
  importance: number;
  confidence: number;
  sensitivity: MemorySensitivity;
  sourceMessageIds: string[];
  extractorVersion: string;
  dedupeKey: string;
  embedding: number[] | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OutboxEvent {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  status: "pending" | "dispatched" | "failed";
  createdAt: Date;
  dispatchedAt: Date | null;
}

export interface RelationshipState {
  userId: string;
  characterId: string;
  familiarity: number;
  trust: number;
  affection: number;
  tension: number;
  stage: RelationshipStage;
  intent: RelationshipIntent;
  interactionCount: number;
  lastInteractionAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RelationshipSignals {
  familiarity?: number;
  trust?: number;
  affection?: number;
  tension?: number;
}

export interface TraitSignal {
  attributeId: string;
  direction: 1 | -1;
  strength: number;
  kind: TraitSignalKind;
  confidence: number;
  note: string;
}

export interface TraitEvidence {
  id: string;
  userId: string;
  characterId: string;
  attributeId: string;
  direction: number;
  strength: number;
  confidence: number;
  kind: TraitSignalKind;
  sourceMessageIds: string[];
  note: string;
  createdAt: Date;
}

export interface TraitUpdate {
  id: string;
  userId: string;
  characterId: string;
  attributeId: string;
  beforeWeight: number;
  afterWeight: number;
  reason: string;
  evidenceIds: string[];
  approvedBy: "auto" | "user";
  createdAt: Date;
}

export interface ProfileReview {
  id: string;
  userId: string;
  characterId: string;
  content: string;
  memoryIds: string[];
  sensitivity: MemorySensitivity;
  status: ProfileReviewStatus;
  createdAt: Date;
  reviewedAt: Date | null;
  invalidatedAt: Date | null;
}

export type MemoryDerivationKind = "conversation_summary" | "reflection";

export interface MemoryDerivation {
  derivedMemoryId: string;
  sourceMemoryId: string;
  kind: MemoryDerivationKind;
  createdAt: Date;
}

export type TelegramLinkStatus = "active" | "revoked";

export interface TelegramBotSettingsRecord {
  id: string;
  tokenCiphertext: string;
  tokenHint: string;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface TelegramLink {
  id: string;
  userId: string;
  chatId: string;
  username: string | null;
  status: TelegramLinkStatus;
  activeConversationId: string | null;
  linkedAt: Date;
  revokedAt: Date | null;
}

export interface TelegramBindCode {
  code: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface MemoryExtractionRunPayload {
  memoryIds: string[];
  sourceMessageIds: string[];
  relationshipSignals: RelationshipSignals;
  traitSignals: TraitSignal[];
  messageCount: number;
}

export interface MemoryExtractionRun {
  id: string;
  conversationId: string;
  userId: string;
  characterId: string;
  windowStartMessageId: string;
  windowEndMessageId: string;
  payload: MemoryExtractionRunPayload;
  status: MemoryExtractionRunStatus;
  attempts: number;
  createdAt: Date;
  appliedAt: Date | null;
}

export type TelegramOutboundStatus = "pending" | "sent" | "failed";
export type TelegramOutboundKind = "text" | "sticker" | "typing";

export interface TelegramOutboundMessage {
  conversationId?: string | null;
  id: string;
  chatId: string;
  kind: TelegramOutboundKind;
  text: string;
  stickerFileId: string | null;
  replyToMessageId: string | null;
  status: TelegramOutboundStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
  sentAt: Date | null;
}

export interface ProactivePreferences {
  userId: string;
  characterId: string;
  enabled: boolean;
  frequency: ProactiveFrequency;
  quietStart: string;
  quietEnd: string;
  timezone: string;
  pausedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProactiveTrigger {
  id: string;
  userId: string;
  characterId: string;
  conversationId: string;
  kind: ProactiveTriggerKind;
  reason: string;
  score: number;
  status: ProactiveTriggerStatus;
  messageId: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  sentAt: Date | null;
}

export interface ProactiveFeedback {
  id: string;
  userId: string;
  characterId: string;
  messageId: string;
  triggerId: string | null;
  rating: ProactiveFeedbackRating;
  note: string | null;
  createdAt: Date;
}

export interface ProactiveRecentRating {
  kind: ProactiveTriggerKind;
  rating: ProactiveFeedbackRating;
  createdAt: Date;
}

export interface ChatTurn {
  conversationId: string;
  revision: number;
  leafMessageId: string;
  channel: "web" | "telegram";
  telegramChatId: string | null;
  firstReceivedAt: Date;
  lastReceivedAt: Date;
  dueAt: Date;
  leaseUntil: Date | null;
  status: "pending" | "generating" | "idle" | "failed";
  interruptions: number;
  error: string | null;
}

export interface ImageAttachment extends ImageAttachmentDto {
  ownerId: string;
  conversationId: string;
  original: Uint8Array;
  data: Uint8Array;
  sourceKey: string | null;
  createdAt: Date;
}

export interface ProcessedImage {
  mediaType: ImageMediaType;
  width: number;
  height: number;
  data: Uint8Array;
}

export interface MediaProviderConfig {
  id: string;
  userId: string;
  name: string;
  kind: MediaProviderKind;
  baseUrl: string;
  apiKeyCiphertext: string | null;
  apiKeyHint: string | null;
  workflow: Record<string, unknown>;
  mapping: ComfyMapping;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CharacterVisualProfile {
  characterId: string;
  appearancePrompt: string;
  style: string;
  negativePrompt: string;
  seedLock: number | null;
  providerId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CharacterReferenceImage {
  id: string;
  characterId: string;
  mediaType: ImageMediaType;
  width: number;
  height: number;
  sha256: string;
  data: Uint8Array;
  position: number;
  createdAt: Date;
}

export interface MediaAsset {
  id: string;
  ownerId: string;
  characterId: string;
  mediaType: ImageMediaType;
  width: number;
  height: number;
  sha256: string;
  data: Uint8Array;
  providerConfigId: string | null;
  prompt: string;
  negativePrompt: string;
  seed: number | null;
  params: Record<string, unknown>;
  createdAt: Date;
}

export interface SearchSettings {
  userId: string;
  enabled: boolean;
  apiKeyCiphertext: string | null;
  apiKeyHint: string | null;
  updatedAt: Date;
}

export interface EvalRun {
  id: string;
  ownerId: string;
  title: string;
  source: "imported" | "generated";
  status: "active" | "closed";
  sourceHash: string | null;
  dataset: Record<string, unknown>;
  model: string | null;
  createdAt: Date;
}

export interface EvalCase {
  id: string;
  runId: string;
  caseKey: string;
  characterName: string;
  counterpartName: string | null;
  mode: "companion" | "work" | null;
  relationship: string | null;
  prehistory: Array<{ speaker: "user" | "character"; text: string }>;
  userMessages: string[];
  acceptableStrategies: string[];
  factConstraints: string[];
  scoringAnchor: string | null;
  blindOrder: "AB" | "BA";
  orderIndex: number;
  createdAt: Date;
}

export interface EvalSample {
  id: string;
  runId: string;
  caseId: string;
  slot: "A" | "B";
  variantLabel: string;
  variantConfig: Record<string, unknown>;
  deliveredText: string;
  rawText: string;
  internalPolicy: unknown;
  meta: Record<string, unknown>;
  createdAt: Date;
}

export interface EvalRating {
  id: string;
  runId: string;
  caseId: string;
  reviewerId: string;
  preference: EvalPreference;
  scores: EvalScore | null;
  tags: EvalRatingTag[];
  annotations: Array<{ sampleId: string | null; quote: string }>;
  rewrite: string | null;
  status: "active" | "revoked";
  createdAt: Date;
  revokedAt: Date | null;
}
