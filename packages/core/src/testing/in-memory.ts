import type {
  EvalRepository,
  AttachmentRepository,
  SearchSettingsRepository,
  ImageAttachment,
  SearchSettings,
  ChatTools,
} from "../index.ts";
import type {
  ChatMode,
  ComfyMapping,
  DialoguePolicyMode,
  GeneratedImageDto,
  ImageAttachmentDto,
  MemoryRealm,
} from "@secho/contracts";
import { createSecretCipher } from "../crypto.ts";
import { toGeneratedImageDto } from "../dto.ts";
import { MediaGenerationService } from "../media-generation-service.ts";
import type { ChatTurn, ChatTurnRepository } from "../index.ts";
import type {
  AttributeDefinition,
  AttributePlan,
  LlmProvider,
  LlmRequest,
  LlmStreamResult,
  LlmTextResult,
  LlmUsage,
} from "@secho/contracts";
import { compilePrompt } from "@secho/contracts";
import type {
  CharacterRecord,
  CharacterReferenceImage,
  CharacterVersion,
  CharacterVisualProfile,
  Conversation,
  ConversationWithLastMessage,
  EvalCase,
  EvalRating,
  EvalRun,
  EvalSample,
  RecentlyActiveConversation,
  LlmProviderConfig,
  LoreEntry,
  MediaAsset,
  MediaProviderConfig,
  ProcessedImage,
  RelationshipState,
  TraitEvidence,
  TraitUpdate,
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
  TelegramBindCode,
  TelegramBotSettingsRecord,
  TelegramLink,
  TelegramOutboundMessage,
  UsageEvent,
  UserCharacterAddress,
} from "../entities.ts";
import type {
  CharacterReferenceImageRepository,
  CharacterRepository,
  CharacterVisualProfileRepository,
  ChatModelConfig,
  Clock,
  CompiledPrompt,
  ConversationRepository,
  AddCharacterVersionRecord,
  CreateCharacterRecord,
  CreateConversationRecord,
  IdGenerator,
  ImageProcessor,
  LlmProviderConfigRepository,
  LlmProviderResolver,
  MediaAssetRepository,
  MediaImageGenerationRequest,
  MediaImageGenerationResult,
  MediaImageProvider,
  MediaImageProviderConnectionInput,
  MediaImageProviderTestResult,
  MediaProviderConfigRepository,
  LoreEntryRepository,
  MemoryDerivationRepository,
  MemoryExtractionRunRepository,
  MemoryQuery,
  MemoryRepository,
  MemoryUpdatePatch,
  MemoryRetriever,
  OutboxRepository,
  ProactiveFeedbackRepository,
  ProactivePreferencesRepository,
  ProactiveTriggerRepository,
  ProfileReviewRepository,
  RelationshipRepository,
  TraitAdaptationProjector,
  TraitRepository,
  UserCharacterAddressRepository,
  MessageRepository,
  PromptComposeInput,
  PromptComposer,
  PromptSnapshotRepository,
  RedeemBindCodeInput,
  Repositories,
  TelegramGatewayRepository,
  TelegramRepository,
  UnitOfWork,
  UsageRepository,
} from "../ports.ts";
import { LlmProviderConfigSettingsAdapter } from "../llm-provider-config-adapter.ts";
import { ChatServiceError } from "../errors.ts";

export const EMPTY_ATTRIBUTE_PLAN: AttributePlan = {
  templateVersion: "persona-test",
  selections: [],
  dropped: [],
  conflicts: [],
  synergies: [],
  categoryBudgets: {
    appearance: 0,
    personality: 0,
    relationship: 0,
    speech: 0,
    habit: 0,
    ability: 0,
    background: 0,
  },
  hash: "test-plan-hash",
};

const DEFAULT_USAGE: LlmUsage = {
  inputTokens: 12,
  outputTokens: 4,
  totalTokens: 16,
  latencyMs: 80,
};

export class InMemoryCharacterRepository implements CharacterRepository {
  readonly characters: CharacterRecord[] = [];
  readonly versions: CharacterVersion[] = [];
  private readonly loreItems: LoreEntry[];

  constructor(loreItems: LoreEntry[] = []) {
    this.loreItems = loreItems;
  }

  onDelete: ((characterId: string) => void) | undefined;

  async deleteOwned(ownerId: string, characterId: string): Promise<boolean> {
    const index = this.characters.findIndex((c) => c.id === characterId && c.ownerId === ownerId);
    if (index < 0) return false;
    this.characters.splice(index, 1);
    for (let i = this.versions.length - 1; i >= 0; i--)
      if (this.versions[i]?.characterId === characterId) this.versions.splice(i, 1);
    this.onDelete?.(characterId);
    return true;
  }

  async createWithVersion(input: CreateCharacterRecord): Promise<CharacterRecord> {
    const version: CharacterVersion = {
      id: input.versionId,
      characterId: input.id,
      version: 1,
      core: input.core,
      profile: input.profile,
      attributeWeights: input.attributeWeights,
      sourceCard: input.sourceCard,
      createdAt: input.createdAt,
    };
    const record: CharacterRecord = {
      id: input.id,
      ownerId: input.ownerId,
      name: input.name,
      nickname: input.nickname,
      visibility: "private",
      personaFrozen: input.personaFrozen,
      currentVersionId: version.id,
      currentVersion: version,
      createdAt: input.createdAt,
    };
    this.versions.push(version);
    this.characters.push(record);
    for (const draft of input.loreEntries)
      this.loreItems.push({ ...draft, characterVersionId: version.id });
    return record;
  }

  async addVersion(input: AddCharacterVersionRecord): Promise<CharacterRecord> {
    const character = this.characters.find((item) => item.id === input.characterId);
    if (!character) throw new Error(`character ${input.characterId} 不存在`);
    const version: CharacterVersion = {
      id: input.versionId,
      characterId: input.characterId,
      version:
        Math.max(
          0,
          ...this.versions
            .filter((item) => item.characterId === input.characterId)
            .map((item) => item.version),
        ) + 1,
      core: input.core,
      profile: input.profile,
      attributeWeights: input.attributeWeights,
      sourceCard: input.sourceCard,
      createdAt: input.createdAt,
    };
    this.versions.push(version);
    for (const draft of input.loreEntries)
      this.loreItems.push({ ...draft, characterVersionId: version.id });
    character.currentVersionId = version.id;
    character.currentVersion = version;
    return character;
  }

  async activateVersion(characterId: string, versionId: string): Promise<CharacterRecord> {
    const character = this.characters.find((item) => item.id === characterId);
    if (!character) throw new Error(`character ${characterId} 不存在`);
    const version = this.versions.find((item) => item.id === versionId);
    if (!version) throw new Error(`version ${versionId} 不存在`);
    character.currentVersionId = version.id;
    character.currentVersion = version;
    return character;
  }

  async setPersonaFrozen(
    ownerId: string,
    characterId: string,
    frozen: boolean,
  ): Promise<CharacterRecord | null> {
    const character = this.characters.find(
      (item) => item.id === characterId && item.ownerId === ownerId,
    );
    if (!character) return null;
    character.personaFrozen = frozen;
    return character;
  }

  async findById(id: string): Promise<CharacterRecord | null> {
    return this.characters.find((character) => character.id === id) ?? null;
  }

  async findVersion(versionId: string): Promise<CharacterVersion | null> {
    return this.versions.find((version) => version.id === versionId) ?? null;
  }

  async listVersions(characterId: string): Promise<CharacterVersion[]> {
    return this.versions
      .filter((version) => version.characterId === characterId)
      .sort((left, right) => left.version - right.version);
  }

  async listByOwner(ownerId: string): Promise<CharacterRecord[]> {
    return this.characters.filter((character) => character.ownerId === ownerId);
  }
}

export class InMemoryConversationRepository implements ConversationRepository {
  readonly items: Conversation[] = [];
  private readonly messages: InMemoryMessageRepository | null;

  constructor(messages: InMemoryMessageRepository | null = null) {
    this.messages = messages;
  }

  async lock(id: string): Promise<Conversation | null> {
    return this.findById(id);
  }

  async create(input: CreateConversationRecord): Promise<Conversation> {
    const conversation: Conversation = {
      id: input.id,
      ownerId: input.ownerId,
      characterId: input.characterId,
      characterVersionId: input.characterVersionId,
      mode: input.mode,
      title: input.title,
      activeLeafMessageId: null,
      memoryCursorMessageId: null,
      createdAt: input.createdAt,
    };
    this.items.push(conversation);
    return conversation;
  }

  async findById(id: string): Promise<Conversation | null> {
    return this.items.find((conversation) => conversation.id === id) ?? null;
  }

  async listByOwnerWithPreview(ownerId: string): Promise<ConversationWithLastMessage[]> {
    const messages = this.messages?.items ?? [];
    return this.items
      .filter((conversation) => conversation.ownerId === ownerId)
      .map((conversation) => {
        const latest = messages
          .filter((message) => message.conversationId === conversation.id)
          .reduce<Message | null>(
            (latest, message) =>
              latest === null || message.createdAt > latest.createdAt ? message : latest,
            null,
          );
        return {
          ...conversation,
          lastMessage:
            latest === null
              ? null
              : {
                  createdAt: latest.createdAt,
                  preview: Array.from(latest.content).slice(0, 80).join(""),
                },
        };
      })
      .sort((left, right) => {
        const leftTime = (left.lastMessage?.createdAt ?? left.createdAt).getTime();
        const rightTime = (right.lastMessage?.createdAt ?? right.createdAt).getTime();
        return rightTime - leftTime;
      });
  }

  async setMemoryCursor(conversationId: string, messageId: string | null): Promise<void> {
    const conversation = this.items.find((item) => item.id === conversationId);
    if (conversation) conversation.memoryCursorMessageId = messageId;
  }

  async listRecentlyActive(limit: number, mode?: ChatMode): Promise<RecentlyActiveConversation[]> {
    const messages = this.messages?.items ?? [];
    const latestActivity = new Map<
      string,
      { entry: RecentlyActiveConversation; activityAt: number }
    >();
    for (const conversation of this.items) {
      if (mode !== undefined && conversation.mode !== mode) continue;
      const latest = messages
        .filter((message) => message.conversationId === conversation.id)
        .reduce<Message | null>(
          (current, message) =>
            current === null || message.createdAt > current.createdAt ? message : current,
          null,
        );
      const entry: RecentlyActiveConversation = {
        ownerId: conversation.ownerId,
        characterId: conversation.characterId,
        conversationId: conversation.id,
        lastMessageAt: latest?.createdAt ?? null,
      };
      const activityAt = (entry.lastMessageAt ?? conversation.createdAt).getTime();
      const key = `${conversation.ownerId}:${conversation.characterId}`;
      const existing = latestActivity.get(key);
      if (existing === undefined || activityAt > existing.activityAt)
        latestActivity.set(key, { entry, activityAt });
    }
    return [...latestActivity.values()]
      .sort(
        (left, right) =>
          right.activityAt - left.activityAt ||
          left.entry.conversationId.localeCompare(right.entry.conversationId),
      )
      .slice(0, limit)
      .map((item) => item.entry);
  }

  onLeafChanged: ((conversationId: string) => void) | undefined;

  async setActiveLeaf(conversationId: string, messageId: string): Promise<void> {
    const conversation = this.items.find((item) => item.id === conversationId);
    if (!conversation) throw new Error(`conversation ${conversationId} 不存在`);
    conversation.activeLeafMessageId = messageId;
    this.onLeafChanged?.(conversationId);
  }
}

export class InMemoryMessageRepository implements MessageRepository {
  readonly items: Message[] = [];
  private readonly mediaLinks = new Map<string, string[]>();
  private readonly mediaAssets: InMemoryMediaAssetRepository | null;

  constructor(mediaAssets: InMemoryMediaAssetRepository | null = null) {
    this.mediaAssets = mediaAssets;
  }

  async findByInputKey(inputKey: string): Promise<Message | null> {
    const message = this.items.find((m) => m.inputKey === inputKey) ?? null;
    return message ? (this.withMedia([message])[0] ?? null) : null;
  }

  async setRoleState(messageId: string, state: NonNullable<Message["roleState"]>): Promise<void> {
    const message = this.items.find((m) => m.id === messageId);
    if (message) message.roleState = structuredClone(state);
  }

  async insert(message: Message): Promise<void> {
    this.items.push({ ...message });
  }

  async linkMedia(messageId: string, assetIds: readonly string[]): Promise<void> {
    const linked = this.mediaLinks.get(messageId) ?? [];
    for (const assetId of assetIds) if (!linked.includes(assetId)) linked.push(assetId);
    if (linked.length > 0) this.mediaLinks.set(messageId, linked);
  }

  async findById(id: string): Promise<Message | null> {
    const message = this.items.find((item) => item.id === id);
    return message ? (this.withMedia([message])[0] ?? null) : null;
  }

  async listSiblings(conversationId: string, parentId: string | null): Promise<Message[]> {
    return this.withMedia(
      this.items
        .filter(
          (message) =>
            message.conversationId === conversationId &&
            (message.parentId ?? null) === (parentId ?? null),
        )
        .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime()),
    );
  }

  async listPathTo(messageId: string | null): Promise<Message[]> {
    if (!messageId) return [];
    const byId = new Map(this.items.map((message) => [message.id, message]));
    const path: Message[] = [];
    let current = byId.get(messageId);
    while (current) {
      path.unshift({ ...current });
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return this.withMedia(path);
  }

  removeMediaForMissingMessages(): void {
    for (const messageId of [...this.mediaLinks.keys()])
      if (!this.items.some((message) => message.id === messageId))
        this.mediaLinks.delete(messageId);
  }

  private withMedia(messages: Message[]): Message[] {
    if (this.mediaAssets === null) return messages;
    const assets = this.mediaAssets.items;
    return messages.map((message) => {
      const ids = this.mediaLinks.get(message.id);
      if (!ids?.length) return message;
      const media: GeneratedImageDto[] = ids.flatMap((id) => {
        const asset = assets.find((item) => item.id === id);
        return asset ? [toGeneratedImageDto(asset)] : [];
      });
      return media.length ? { ...message, media } : message;
    });
  }
}

export class InMemoryPromptSnapshotRepository implements PromptSnapshotRepository {
  readonly items: PromptSnapshot[] = [];

  async setTrace(id: string, trace: NonNullable<PromptSnapshot["trace"]>): Promise<void> {
    const item = this.items.find((row) => row.id === id);
    if (item) item.trace = structuredClone(trace);
  }

  async setPolicy(id: string, policy: NonNullable<PromptSnapshot["policy"]> | null): Promise<void> {
    const item = this.items.find((row) => row.id === id);
    if (!item) return;
    if (policy === null) item.policy = null;
    else item.policy = structuredClone(policy);
  }

  async insert(snapshot: PromptSnapshot): Promise<void> {
    this.items.push(snapshot);
  }

  async findById(id: string): Promise<PromptSnapshot | null> {
    return this.items.find((snapshot) => snapshot.id === id) ?? null;
  }
}

export class InMemoryUsageRepository implements UsageRepository {
  readonly items: UsageEvent[] = [];

  async insert(event: UsageEvent): Promise<void> {
    this.items.push(event);
  }
}

export class InMemoryUserCharacterAddressRepository implements UserCharacterAddressRepository {
  readonly items: UserCharacterAddress[] = [];

  async findByUserAndCharacter(
    userId: string,
    characterId: string,
  ): Promise<UserCharacterAddress | null> {
    return (
      this.items.find((item) => item.userId === userId && item.characterId === characterId) ?? null
    );
  }

  async upsert(record: UserCharacterAddress): Promise<UserCharacterAddress> {
    const index = this.items.findIndex(
      (item) => item.userId === record.userId && item.characterId === record.characterId,
    );
    if (index >= 0) this.items[index] = record;
    else this.items.push(record);
    return record;
  }

  async delete(userId: string, characterId: string): Promise<void> {
    const index = this.items.findIndex(
      (item) => item.userId === userId && item.characterId === characterId,
    );
    if (index >= 0) this.items.splice(index, 1);
  }
}

export class InMemoryLoreEntryRepository implements LoreEntryRepository {
  readonly items: LoreEntry[] = [];

  async listByCharacterVersion(characterVersionId: string): Promise<LoreEntry[]> {
    return this.items.filter((entry) => entry.characterVersionId === characterVersionId);
  }
}

export class InMemoryLlmProviderConfigRepository implements LlmProviderConfigRepository {
  readonly items: LlmProviderConfig[] = [];

  async listByUser(userId: string): Promise<LlmProviderConfig[]> {
    return this.items.filter((item) => item.userId === userId);
  }

  async findById(id: string): Promise<LlmProviderConfig | null> {
    return this.items.find((item) => item.id === id) ?? null;
  }

  async findActiveByUser(userId: string): Promise<LlmProviderConfig | null> {
    return this.items.find((item) => item.userId === userId && item.isActive) ?? null;
  }

  async create(config: LlmProviderConfig): Promise<LlmProviderConfig> {
    this.items.push(config);
    return config;
  }

  async update(config: LlmProviderConfig): Promise<LlmProviderConfig> {
    const index = this.items.findIndex((item) => item.id === config.id);
    if (index < 0) throw new Error(`llm provider config ${config.id} 不存在`);
    this.items[index] = config;
    return config;
  }

  async delete(id: string): Promise<void> {
    const index = this.items.findIndex((item) => item.id === id);
    if (index >= 0) this.items.splice(index, 1);
  }

  async deleteAllByUser(userId: string): Promise<void> {
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      if (this.items[index]?.userId === userId) this.items.splice(index, 1);
    }
  }

  async activate(userId: string, id: string): Promise<LlmProviderConfig | null> {
    const target = this.items.find((item) => item.userId === userId && item.id === id);
    if (!target) return null;
    for (const item of this.items) {
      if (item.userId === userId) item.isActive = item.id === id;
    }
    return target;
  }
}

export class InMemoryMediaProviderConfigRepository implements MediaProviderConfigRepository {
  readonly items: MediaProviderConfig[] = [];

  async listByUser(userId: string): Promise<MediaProviderConfig[]> {
    return this.items.filter((item) => item.userId === userId);
  }

  async findById(id: string): Promise<MediaProviderConfig | null> {
    return this.items.find((item) => item.id === id) ?? null;
  }

  async findActiveByUser(userId: string): Promise<MediaProviderConfig | null> {
    return this.items.find((item) => item.userId === userId && item.isActive) ?? null;
  }

  async create(config: MediaProviderConfig): Promise<MediaProviderConfig> {
    this.items.push(config);
    return config;
  }

  async update(config: MediaProviderConfig): Promise<MediaProviderConfig> {
    const index = this.items.findIndex((item) => item.id === config.id);
    if (index < 0) throw new Error(`media provider config ${config.id} 不存在`);
    this.items[index] = config;
    return config;
  }

  async delete(id: string): Promise<void> {
    const index = this.items.findIndex((item) => item.id === id);
    if (index >= 0) this.items.splice(index, 1);
  }

  async activate(userId: string, id: string): Promise<MediaProviderConfig | null> {
    const target = this.items.find((item) => item.userId === userId && item.id === id);
    if (!target) return null;
    for (const item of this.items) {
      if (item.userId === userId) item.isActive = item.id === id;
    }
    return target;
  }
}

export class InMemoryCharacterVisualProfileRepository implements CharacterVisualProfileRepository {
  readonly items: CharacterVisualProfile[] = [];

  async find(characterId: string): Promise<CharacterVisualProfile | null> {
    return this.items.find((item) => item.characterId === characterId) ?? null;
  }

  async upsert(profile: CharacterVisualProfile): Promise<CharacterVisualProfile> {
    const index = this.items.findIndex((item) => item.characterId === profile.characterId);
    if (index < 0) this.items.push(profile);
    else this.items[index] = profile;
    return profile;
  }
}

export class InMemoryCharacterReferenceImageRepository implements CharacterReferenceImageRepository {
  readonly items: CharacterReferenceImage[] = [];

  async list(characterId: string): Promise<CharacterReferenceImage[]> {
    return this.items
      .filter((item) => item.characterId === characterId)
      .sort((left, right) => left.position - right.position);
  }

  async find(characterId: string, imageId: string): Promise<CharacterReferenceImage | null> {
    return (
      this.items.find((item) => item.characterId === characterId && item.id === imageId) ?? null
    );
  }

  async findBySha(characterId: string, sha256: string): Promise<CharacterReferenceImage | null> {
    return (
      this.items.find((item) => item.characterId === characterId && item.sha256 === sha256) ?? null
    );
  }

  async insert(image: CharacterReferenceImage): Promise<CharacterReferenceImage> {
    this.items.push(image);
    return image;
  }

  async delete(characterId: string, imageId: string): Promise<boolean> {
    const index = this.items.findIndex(
      (item) => item.characterId === characterId && item.id === imageId,
    );
    if (index < 0) return false;
    this.items.splice(index, 1);
    return true;
  }

  async maxPosition(characterId: string): Promise<number | null> {
    const positions = this.items
      .filter((item) => item.characterId === characterId)
      .map((item) => item.position);
    return positions.length === 0 ? null : Math.max(...positions);
  }
}

export class InMemoryMediaAssetRepository implements MediaAssetRepository {
  readonly items: MediaAsset[] = [];

  async insert(asset: MediaAsset): Promise<MediaAsset> {
    this.items.push(asset);
    return asset;
  }

  async findById(id: string): Promise<MediaAsset | null> {
    return this.items.find((item) => item.id === id) ?? null;
  }

  async listByCharacter(ownerId: string, characterId: string): Promise<MediaAsset[]> {
    return this.items.filter(
      (item) => item.ownerId === ownerId && item.characterId === characterId,
    );
  }
}

export function createStaticLlmResolver(
  provider: LlmProvider,
  model = "test-model",
): LlmProviderResolver {
  return { resolve: async () => ({ provider, model }) };
}

export class InMemoryMemoryRepository implements MemoryRepository {
  readonly items: Memory[] = [];

  async insert(memory: MemoryDraft): Promise<Memory> {
    const record: Memory = { ...memory, status: "active", lastAccessedAt: null };
    this.items.push(record);
    return record;
  }

  async findById(memoryId: string): Promise<Memory | null> {
    return this.items.find((item) => item.id === memoryId) ?? null;
  }

  async findByDedupeKey(
    userId: string,
    characterId: string,
    realm: MemoryRealm,
    dedupeKey: string,
  ): Promise<Memory | null> {
    return (
      this.items.find(
        (item) =>
          item.userId === userId &&
          item.characterId === characterId &&
          item.realm === realm &&
          item.dedupeKey === dedupeKey &&
          item.status === "active",
      ) ?? null
    );
  }

  async list(query: MemoryQuery): Promise<Memory[]> {
    const statuses = query.statuses ?? ["active"];
    return this.items
      .filter(
        (item) =>
          item.userId === query.userId &&
          item.characterId === query.characterId &&
          statuses.includes(item.status) &&
          (query.realms === undefined || query.realms.includes(item.realm)) &&
          (query.kinds === undefined || query.kinds.includes(item.kind)) &&
          (query.visibleInConversationId === undefined ||
            item.scope !== "conversation" ||
            item.conversationId === query.visibleInConversationId),
      )
      .slice(0, query.limit ?? 500);
  }

  async update(memoryId: string, patch: MemoryUpdatePatch, updatedAt: Date): Promise<Memory> {
    const index = this.items.findIndex((item) => item.id === memoryId);
    if (index < 0) throw new Error(`memory ${memoryId} 不存在`);
    const current = this.items[index];
    if (!current) throw new Error(`memory ${memoryId} 不存在`);
    const next: Memory = {
      ...current,
      ...(patch.content === undefined ? {} : { content: patch.content }),
      ...(patch.importance === undefined ? {} : { importance: patch.importance }),
      ...(patch.status === undefined ? {} : { status: patch.status }),
      ...(patch.realm === undefined ? {} : { realm: patch.realm }),
      ...(patch.dedupeKey === undefined ? {} : { dedupeKey: patch.dedupeKey }),
      ...(patch.embedding === undefined ? {} : { embedding: patch.embedding }),
      updatedAt,
    };
    this.items[index] = next;
    return next;
  }

  async touchAccessed(memoryIds: string[], at: Date): Promise<void> {
    for (const memory of this.items) if (memoryIds.includes(memory.id)) memory.lastAccessedAt = at;
  }
}

export class InMemoryMemoryDerivationRepository implements MemoryDerivationRepository {
  readonly items: MemoryDerivation[] = [];

  async insertMany(derivations: MemoryDerivation[]): Promise<void> {
    for (const derivation of derivations) {
      const exists = this.items.some(
        (item) =>
          item.derivedMemoryId === derivation.derivedMemoryId &&
          item.sourceMemoryId === derivation.sourceMemoryId,
      );
      if (!exists) this.items.push({ ...derivation });
    }
  }

  async listDerivedIds(sourceMemoryId: string): Promise<string[]> {
    return this.directDerivedIds(sourceMemoryId);
  }

  async listDescendantDerivedIds(sourceMemoryId: string): Promise<string[]> {
    const descendants: string[] = [];
    const visited = new Set<string>();
    const queue = [sourceMemoryId];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) continue;
      for (const derivedId of this.directDerivedIds(current)) {
        if (visited.has(derivedId)) continue;
        visited.add(derivedId);
        descendants.push(derivedId);
        queue.push(derivedId);
      }
    }
    return descendants;
  }

  private directDerivedIds(sourceMemoryId: string): string[] {
    return [
      ...new Set(
        this.items
          .filter((item) => item.sourceMemoryId === sourceMemoryId)
          .map((item) => item.derivedMemoryId),
      ),
    ];
  }
}

export class InMemoryMemoryExtractionRunRepository implements MemoryExtractionRunRepository {
  readonly items: MemoryExtractionRun[] = [];

  async insert(run: MemoryExtractionRun): Promise<MemoryExtractionRun> {
    this.items.push(run);
    return run;
  }

  async findById(runId: string): Promise<MemoryExtractionRun | null> {
    return this.items.find((item) => item.id === runId) ?? null;
  }

  async findPendingByConversation(conversationId: string): Promise<MemoryExtractionRun[]> {
    return this.items.filter(
      (item) => item.conversationId === conversationId && item.status === "pending",
    );
  }

  async markApplied(runId: string, appliedAt: Date): Promise<MemoryExtractionRun | null> {
    const run = this.items.find((item) => item.id === runId);
    if (!run || run.status !== "pending") return null;
    run.status = "applied";
    run.appliedAt = appliedAt;
    return run;
  }

  async incrementAttempts(runId: string): Promise<void> {
    const run = this.items.find((item) => item.id === runId);
    if (run) run.attempts += 1;
  }
}

export class InMemoryOutboxRepository implements OutboxRepository {
  readonly items: OutboxEvent[] = [];

  async insert(event: {
    id: string;
    type: string;
    payload: Record<string, unknown>;
    createdAt: Date;
  }): Promise<void> {
    this.items.push({ ...event, status: "pending", dispatchedAt: null });
  }

  async listPending(limit: number): Promise<OutboxEvent[]> {
    return this.items.filter((item) => item.status === "pending").slice(0, limit);
  }

  async markDispatched(ids: string[], at: Date): Promise<void> {
    for (const event of this.items)
      if (ids.includes(event.id)) {
        event.status = "dispatched";
        event.dispatchedAt = at;
      }
  }
}

export function createMemoryRetrieverStub(memories: Memory[] = []): MemoryRetriever {
  return { retrieve: async () => memories };
}

export class InMemoryRelationshipRepository implements RelationshipRepository {
  readonly items: RelationshipState[] = [];

  async find(userId: string, characterId: string): Promise<RelationshipState | null> {
    return (
      this.items.find((item) => item.userId === userId && item.characterId === characterId) ?? null
    );
  }

  async upsert(state: RelationshipState): Promise<RelationshipState> {
    const index = this.items.findIndex(
      (item) => item.userId === state.userId && item.characterId === state.characterId,
    );
    if (index >= 0) this.items[index] = state;
    else this.items.push(state);
    return state;
  }
}

export class InMemoryTraitRepository implements TraitRepository {
  readonly evidence: TraitEvidence[] = [];
  readonly updates: TraitUpdate[] = [];

  async appendEvidence(evidence: TraitEvidence): Promise<void> {
    this.evidence.push(evidence);
  }

  async appendUpdates(updates: TraitUpdate[]): Promise<void> {
    this.updates.push(...updates);
  }

  async aggregateDeltas(userId: string, characterId: string): Promise<Record<string, number>> {
    const deltas: Record<string, number> = {};
    for (const item of this.updates) {
      if (item.userId !== userId || item.characterId !== characterId) continue;
      deltas[item.attributeId] =
        (deltas[item.attributeId] ?? 0) + (item.afterWeight - item.beforeWeight);
    }
    return deltas;
  }

  async listEvidence(userId: string, characterId: string, limit: number): Promise<TraitEvidence[]> {
    return this.evidence
      .filter((item) => item.userId === userId && item.characterId === characterId)
      .slice(-limit);
  }

  async listUpdates(userId: string, characterId: string, limit: number): Promise<TraitUpdate[]> {
    return this.updates
      .filter((item) => item.userId === userId && item.characterId === characterId)
      .slice(-limit);
  }

  async findUpdate(updateId: string): Promise<TraitUpdate | null> {
    return this.updates.find((item) => item.id === updateId) ?? null;
  }

  async listPairs(): Promise<Array<{ userId: string; characterId: string }>> {
    const seen = new Map<string, { userId: string; characterId: string }>();
    for (const update of this.updates) {
      const key = `${update.userId}:${update.characterId}`;
      if (!seen.has(key)) seen.set(key, { userId: update.userId, characterId: update.characterId });
    }
    return [...seen.values()];
  }
}

export function createTraitAdaptationProjector(
  offsets: Record<string, number> = {},
): TraitAdaptationProjector {
  return { offsets: async () => offsets };
}

export class InMemoryProfileReviewRepository implements ProfileReviewRepository {
  readonly items: ProfileReview[] = [];
  async insert(review: ProfileReview): Promise<ProfileReview> {
    this.items.push({ ...review });
    return review;
  }
  async findById(reviewId: string): Promise<ProfileReview | null> {
    return this.items.find((item) => item.id === reviewId) ?? null;
  }
  async listPending(userId: string, characterId: string): Promise<ProfileReview[]> {
    return this.items.filter(
      (item) =>
        item.userId === userId &&
        item.characterId === characterId &&
        item.status === "pending" &&
        item.invalidatedAt === null,
    );
  }
  async updateStatus(
    reviewId: string,
    status: ProfileReview["status"],
    reviewedAt: Date,
  ): Promise<ProfileReview> {
    const item = this.items.find((entry) => entry.id === reviewId);
    if (!item) throw new Error("画像审阅不存在");
    item.status = status;
    item.reviewedAt = reviewedAt;
    return item;
  }
  async markInvalidatedByMemoryIds(memoryIds: string[], at: Date): Promise<number> {
    let invalidated = 0;
    for (const review of this.items) {
      if (review.invalidatedAt !== null) continue;
      if (!review.memoryIds.some((memoryId) => memoryIds.includes(memoryId))) continue;
      review.invalidatedAt = at;
      invalidated += 1;
    }
    return invalidated;
  }
}

export class InMemoryTelegramRepository implements TelegramRepository {
  settings: TelegramBotSettingsRecord | null = null;
  readonly links: TelegramLink[] = [];
  readonly bindCodes: TelegramBindCode[] = [];

  async findSettings(): Promise<TelegramBotSettingsRecord | null> {
    return this.settings;
  }

  async upsertSettings(record: TelegramBotSettingsRecord): Promise<TelegramBotSettingsRecord> {
    this.settings = { ...record };
    return this.settings;
  }

  async deleteSettings(): Promise<void> {
    this.settings = null;
  }

  async setActiveConversation(
    linkId: string,
    conversationId: string | null,
  ): Promise<TelegramLink | null> {
    const link = this.links.find((item) => item.id === linkId);
    if (!link) return null;
    link.activeConversationId = conversationId;
    return link;
  }

  async findLinkByChatId(chatId: string): Promise<TelegramLink | null> {
    return this.links.find((link) => link.chatId === chatId) ?? null;
  }

  async listLinksByUser(userId: string): Promise<TelegramLink[]> {
    return this.links
      .filter((link) => link.userId === userId)
      .sort((left, right) => right.linkedAt.getTime() - left.linkedAt.getTime());
  }

  async findActiveBindCode(userId: string, now: Date): Promise<TelegramBindCode | null> {
    return (
      this.bindCodes.find(
        (item) =>
          item.userId === userId &&
          item.usedAt === null &&
          item.expiresAt.getTime() > now.getTime(),
      ) ?? null
    );
  }

  async findBindCode(code: string): Promise<TelegramBindCode | null> {
    return this.bindCodes.find((item) => item.code === code) ?? null;
  }

  async createBindCode(record: TelegramBindCode): Promise<boolean> {
    if (this.bindCodes.some((item) => item.code === record.code)) return false;
    this.bindCodes.push({ ...record });
    return true;
  }

  async redeemBindCode(input: RedeemBindCodeInput): Promise<TelegramLink | null> {
    const record = this.bindCodes.find((item) => item.code === input.code);
    if (
      record === undefined ||
      record.usedAt !== null ||
      record.expiresAt.getTime() <= input.now.getTime() ||
      record.userId !== input.link.userId
    )
      return null;
    record.usedAt = input.now;
    this.links.push({ ...input.link });
    return input.link;
  }

  async revokeLink(userId: string, linkId: string, revokedAt: Date): Promise<TelegramLink | null> {
    const link = this.links.find(
      (item) => item.id === linkId && item.userId === userId && item.status === "active",
    );
    if (link === undefined) return null;
    link.status = "revoked";
    link.revokedAt = revokedAt;
    return { ...link };
  }
}

export class InMemoryTelegramGatewayRepository implements TelegramGatewayRepository {
  readonly receipts = new Map<number, string>();
  readonly outbound: TelegramOutboundMessage[] = [];
  offset: number | null = null;

  async claimUpdate(updateId: number, chatId: string): Promise<boolean> {
    if (this.receipts.has(updateId)) return false;
    this.receipts.set(updateId, chatId);
    return true;
  }

  async getOffset(): Promise<number | null> {
    return this.offset;
  }

  async saveOffset(offset: number): Promise<void> {
    this.offset = offset;
  }

  async enqueueOutbound(message: TelegramOutboundMessage): Promise<void> {
    await this.enqueueOutboundBatch([message]);
  }

  async enqueueOutboundBatch(messages: readonly TelegramOutboundMessage[]): Promise<void> {
    this.outbound.push(...messages);
  }

  async listPendingOutbound(limit: number, now: Date): Promise<TelegramOutboundMessage[]> {
    const heads = new Map<string, TelegramOutboundMessage>();
    for (const item of this.outbound.filter((item) => item.status === "pending")) {
      if (!heads.has(item.chatId)) heads.set(item.chatId, item);
    }
    return [...heads.values()].filter((item) => item.nextAttemptAt <= now).slice(0, limit);
  }

  async nextPendingOutboundAt(): Promise<Date | null> {
    const firstByChat = new Map<string, TelegramOutboundMessage>();
    for (const message of this.outbound.filter((item) => item.status === "pending"))
      if (!firstByChat.has(message.chatId)) firstByChat.set(message.chatId, message);
    const times = [...firstByChat.values()].map((message) => message.nextAttemptAt.getTime());
    return times.length ? new Date(Math.min(...times)) : null;
  }

  async markOutboundSent(id: string, sentAt: Date): Promise<void> {
    const item = this.outbound.find((entry) => entry.id === id);
    if (item) {
      item.status = "sent";
      item.sentAt = sentAt;
    }
  }

  async markOutboundFailed(
    id: string,
    attempts: number,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<void> {
    const item = this.outbound.find((entry) => entry.id === id);
    if (item) {
      item.attempts = attempts;
      item.nextAttemptAt = nextAttemptAt;
      item.lastError = lastError;
    }
  }

  async markOutboundDead(id: string, attempts: number, lastError: string): Promise<void> {
    const item = this.outbound.find((entry) => entry.id === id);
    if (item) {
      item.status = "failed";
      item.attempts = attempts;
      item.lastError = lastError;
    }
  }
}

export class InMemoryProactivePreferencesRepository implements ProactivePreferencesRepository {
  readonly items: ProactivePreferences[] = [];

  async find(userId: string, characterId: string): Promise<ProactivePreferences | null> {
    return (
      this.items.find((item) => item.userId === userId && item.characterId === characterId) ?? null
    );
  }

  async upsert(preferences: ProactivePreferences): Promise<ProactivePreferences> {
    const index = this.items.findIndex(
      (item) => item.userId === preferences.userId && item.characterId === preferences.characterId,
    );
    const record = { ...preferences };
    if (index === -1) this.items.push(record);
    else this.items[index] = record;
    return record;
  }
}

export class InMemoryProactiveTriggerRepository implements ProactiveTriggerRepository {
  readonly items: ProactiveTrigger[] = [];

  async insert(trigger: ProactiveTrigger): Promise<ProactiveTrigger> {
    this.items.push({ ...trigger });
    return trigger;
  }

  async findById(triggerId: string): Promise<ProactiveTrigger | null> {
    return this.items.find((item) => item.id === triggerId) ?? null;
  }

  async listByCharacter(
    userId: string,
    characterId: string,
    limit: number,
  ): Promise<ProactiveTrigger[]> {
    return this.items
      .filter((item) => item.userId === userId && item.characterId === characterId)
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .slice(0, limit);
  }

  async markStatus(
    triggerId: string,
    status: ProactiveTrigger["status"],
    at: Date,
  ): Promise<ProactiveTrigger | null> {
    const trigger = this.items.find((item) => item.id === triggerId);
    if (!trigger) return null;
    trigger.status = status;
    trigger.decidedAt = at;
    if (status === "sent") trigger.sentAt = at;
    return trigger;
  }

  async updateMessageId(triggerId: string, messageId: string): Promise<ProactiveTrigger | null> {
    const trigger = this.items.find((item) => item.id === triggerId);
    if (!trigger) return null;
    trigger.messageId = messageId;
    return trigger;
  }

  async countSentSince(userId: string, characterId: string, since: Date): Promise<number> {
    return this.items.filter(
      (item) =>
        item.userId === userId &&
        item.characterId === characterId &&
        item.status === "sent" &&
        item.sentAt !== null &&
        item.sentAt.getTime() >= since.getTime(),
    ).length;
  }

  async lastSentAt(userId: string, characterId: string): Promise<Date | null> {
    let latest: Date | null = null;
    for (const item of this.items) {
      if (
        item.userId !== userId ||
        item.characterId !== characterId ||
        item.status !== "sent" ||
        item.sentAt === null
      )
        continue;
      if (latest === null || item.sentAt.getTime() > latest.getTime()) latest = item.sentAt;
    }
    return latest;
  }
}

export class InMemoryProactiveFeedbackRepository implements ProactiveFeedbackRepository {
  readonly items: ProactiveFeedback[] = [];
  private readonly triggers: ProactiveTrigger[];

  constructor(triggers: ProactiveTrigger[]) {
    this.triggers = triggers;
  }

  async insert(feedback: ProactiveFeedback): Promise<ProactiveFeedback> {
    this.items.push({ ...feedback });
    return feedback;
  }

  async findByMessage(userId: string, messageId: string): Promise<ProactiveFeedback | null> {
    return (
      this.items.find((item) => item.userId === userId && item.messageId === messageId) ?? null
    );
  }

  async listByTrigger(triggerId: string): Promise<ProactiveFeedback[]> {
    return this.items.filter((item) => item.triggerId === triggerId);
  }

  async listRecentRatings(
    userId: string,
    characterId: string,
    since: Date,
  ): Promise<ProactiveRecentRating[]> {
    const ratings: ProactiveRecentRating[] = [];
    for (const feedback of this.items) {
      if (
        feedback.userId !== userId ||
        feedback.characterId !== characterId ||
        feedback.triggerId === null ||
        feedback.createdAt.getTime() < since.getTime()
      )
        continue;
      const trigger = this.triggers.find((item) => item.id === feedback.triggerId);
      if (trigger === undefined) continue;
      ratings.push({
        kind: trigger.kind,
        rating: feedback.rating,
        createdAt: feedback.createdAt,
      });
    }
    return ratings
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .slice(0, 100);
  }
}

export class InMemoryChatTurnRepository implements ChatTurnRepository {
  readonly items = new Map<string, ChatTurn>();
  async find(id: string): Promise<ChatTurn | null> {
    return structuredClone(this.items.get(id) ?? null);
  }
  async save(turn: ChatTurn): Promise<void> {
    this.items.set(turn.conversationId, structuredClone(turn));
  }
  async listDue(now: Date, limit: number): Promise<ChatTurn[]> {
    return [...this.items.values()]
      .filter(
        (t) =>
          (t.status === "pending" &&
            t.dueAt <= now &&
            (t.leaseUntil === null || t.leaseUntil <= now)) ||
          (t.status === "generating" && t.leaseUntil !== null && t.leaseUntil <= now),
      )
      .slice(0, limit)
      .map((t) => structuredClone(t));
  }
}

export class InMemoryAttachmentRepository implements AttachmentRepository {
  readonly items: ImageAttachment[] = [];
  readonly links = new Map<string, string[]>();
  async insert(image: ImageAttachment): Promise<void> {
    this.items.push(structuredClone(image));
  }
  async find(id: string): Promise<ImageAttachment | null> {
    return this.items.find((image) => image.id === id) ?? null;
  }
  async findBySource(conversationId: string, sourceKey: string): Promise<ImageAttachment | null> {
    return (
      this.items.find(
        (image) => image.conversationId === conversationId && image.sourceKey === sourceKey,
      ) ?? null
    );
  }
  async link(messageId: string, ids: readonly string[]): Promise<void> {
    this.links.set(messageId, [...ids]);
  }
  async infosByMessages(ids: readonly string[]): Promise<Map<string, ImageAttachmentDto[]>> {
    return new Map(
      ids.flatMap((messageId) => {
        const infos = (this.links.get(messageId) ?? [])
          .map((id) => this.items.find((image) => image.id === id)!)
          .map(({ id, mediaType, width, height, sha256 }) => ({
            id,
            mediaType,
            width,
            height,
            sha256,
          }));
        return infos.length ? [[messageId, infos]] : [];
      }),
    );
  }
  async deleteExpiredDrafts(before: Date): Promise<number> {
    const used = new Set([...this.links.values()].flat());
    const expired = this.items.filter((item) => item.createdAt < before && !used.has(item.id));
    for (const item of expired) this.items.splice(this.items.indexOf(item), 1);
    return expired.length;
  }
}
export class InMemorySearchSettingsRepository implements SearchSettingsRepository {
  readonly items = new Map<string, SearchSettings>();
  async find(userId: string): Promise<SearchSettings | null> {
    return this.items.get(userId) ?? null;
  }
  async save(settings: SearchSettings): Promise<void> {
    this.items.set(settings.userId, structuredClone(settings));
  }
}

export class InMemoryEvalRepository implements EvalRepository {
  readonly runs: EvalRun[] = [];
  readonly cases: EvalCase[] = [];
  readonly samples: EvalSample[] = [];
  readonly ratings: EvalRating[] = [];

  async createRun(run: EvalRun): Promise<EvalRun> {
    this.runs.push({ ...run });
    return run;
  }

  async findRun(runId: string): Promise<EvalRun | null> {
    return this.runs.find((run) => run.id === runId) ?? null;
  }

  async findRunBySourceHash(ownerId: string, sourceHash: string): Promise<EvalRun | null> {
    return (
      this.runs.find((run) => run.ownerId === ownerId && run.sourceHash === sourceHash) ?? null
    );
  }

  async listRuns(ownerId: string): Promise<EvalRun[]> {
    return this.runs.filter((run) => run.ownerId === ownerId);
  }

  async closeRun(runId: string): Promise<EvalRun | null> {
    const run = this.runs.find((item) => item.id === runId);
    if (!run) return null;
    run.status = "closed";
    return run;
  }

  async insertCase(record: EvalCase): Promise<EvalCase> {
    this.cases.push({ ...record });
    return record;
  }

  async findCase(caseId: string): Promise<EvalCase | null> {
    return this.cases.find((item) => item.id === caseId) ?? null;
  }

  async findCaseByKey(runId: string, caseKey: string): Promise<EvalCase | null> {
    return this.cases.find((item) => item.runId === runId && item.caseKey === caseKey) ?? null;
  }

  async listCases(runId: string): Promise<EvalCase[]> {
    return this.cases
      .filter((item) => item.runId === runId)
      .sort((left, right) => left.orderIndex - right.orderIndex);
  }

  async insertSamples(samples: readonly EvalSample[]): Promise<void> {
    this.samples.push(...samples.map((sample) => ({ ...sample })));
  }

  async listSamples(runId: string): Promise<EvalSample[]> {
    return this.samples.filter((sample) => sample.runId === runId);
  }

  async listCaseSamples(caseId: string): Promise<EvalSample[]> {
    return this.samples
      .filter((sample) => sample.caseId === caseId)
      .sort((left, right) => left.slot.localeCompare(right.slot));
  }

  async findActiveRating(caseId: string, reviewerId: string): Promise<EvalRating | null> {
    return (
      this.ratings.find(
        (rating) =>
          rating.caseId === caseId &&
          rating.reviewerId === reviewerId &&
          rating.status === "active",
      ) ?? null
    );
  }

  async listRatings(runId: string, reviewerId: string): Promise<EvalRating[]> {
    return this.ratings.filter(
      (rating) => rating.runId === runId && rating.reviewerId === reviewerId,
    );
  }

  async insertRating(rating: EvalRating): Promise<EvalRating> {
    this.ratings.push({ ...rating });
    return rating;
  }

  async revokeRating(
    ownerId: string,
    runId: string,
    ratingId: string,
    revokedAt: Date,
  ): Promise<EvalRating | null> {
    const rating = this.ratings.find(
      (item) =>
        item.id === ratingId &&
        item.runId === runId &&
        item.reviewerId === ownerId &&
        item.status === "active",
    );
    if (!rating) return null;
    rating.status = "revoked";
    rating.revokedAt = revokedAt;
    return rating;
  }
}

export class InMemoryRepositories implements Repositories, UnitOfWork {
  readonly chatTurns = new InMemoryChatTurnRepository();
  readonly eval = new InMemoryEvalRepository();
  readonly attachments = new InMemoryAttachmentRepository();
  readonly searchSettings = new InMemorySearchSettingsRepository();
  readonly lore = new InMemoryLoreEntryRepository();
  readonly characters = new InMemoryCharacterRepository(this.lore.items);
  readonly mediaAssets = new InMemoryMediaAssetRepository();
  readonly messages = new InMemoryMessageRepository(this.mediaAssets);
  readonly conversations = new InMemoryConversationRepository(this.messages);
  readonly snapshots = new InMemoryPromptSnapshotRepository();
  readonly usage = new InMemoryUsageRepository();
  readonly llmProviderConfigs = new InMemoryLlmProviderConfigRepository();
  readonly llmSettings = new LlmProviderConfigSettingsAdapter(this.llmProviderConfigs);
  readonly mediaProviders = new InMemoryMediaProviderConfigRepository();
  readonly visualProfiles = new InMemoryCharacterVisualProfileRepository();
  readonly referenceImages = new InMemoryCharacterReferenceImageRepository();
  readonly addresses = new InMemoryUserCharacterAddressRepository();
  readonly memory = new InMemoryMemoryRepository();
  readonly memoryDerivations = new InMemoryMemoryDerivationRepository();
  readonly outbox = new InMemoryOutboxRepository();
  readonly extractionRuns = new InMemoryMemoryExtractionRunRepository();
  readonly relationships = new InMemoryRelationshipRepository();
  readonly traits = new InMemoryTraitRepository();
  readonly profileReviews = new InMemoryProfileReviewRepository();
  readonly proactivePreferences = new InMemoryProactivePreferencesRepository();
  readonly proactiveTriggers = new InMemoryProactiveTriggerRepository();
  readonly proactiveFeedback = new InMemoryProactiveFeedbackRepository(
    this.proactiveTriggers.items,
  );
  readonly telegram = new InMemoryTelegramRepository();
  readonly telegramGateway = new InMemoryTelegramGatewayRepository();

  constructor() {
    this.conversations.onLeafChanged = (id) => {
      const turn = this.chatTurns.items.get(id);
      if (turn) {
        turn.status = "idle";
        turn.revision++;
        turn.leaseUntil = null;
      }
    };
    this.characters.onDelete = (characterId) => {
      const ids = new Set(
        this.conversations.items.filter((c) => c.characterId === characterId).map((c) => c.id),
      );
      const arrays = [
        this.conversations.items,
        this.messages.items,
        this.snapshots.items,
        this.visualProfiles.items,
        this.referenceImages.items,
        this.mediaAssets.items,
        this.usage.items,
        this.addresses.items,
        this.memory.items,
        this.relationships.items,
        this.telegramGateway.outbound,
        this.attachments.items,
      ];
      for (const array of arrays)
        for (let i = array.length - 1; i >= 0; i--) {
          const row = array[i] as { id?: string; conversationId?: string; characterId?: string };
          if (
            row.characterId === characterId ||
            ids.has(row.conversationId ?? "") ||
            ids.has(row.id ?? "")
          )
            array.splice(i, 1);
        }
      for (const id of ids) this.chatTurns.items.delete(id);
      for (const messageId of this.attachments.links.keys())
        if (!this.messages.items.some((message) => message.id === messageId))
          this.attachments.links.delete(messageId);
      this.messages.removeMediaForMissingMessages();
      for (const link of this.telegram.links)
        if (ids.has(link.activeConversationId ?? "")) link.activeConversationId = null;
    };
  }

  private tail: Promise<unknown> = Promise.resolve();
  run<T>(work: (repositories: Repositories) => Promise<T>): Promise<T> {
    const result = this.tail.then(() => work(this));
    this.tail = result.catch(() => {});
    return result;
  }
}

export interface StubMediaImageProviderOptions {
  testResult?: MediaImageProviderTestResult;
  generate?: (input: MediaImageGenerationRequest) => Promise<MediaImageGenerationResult>;
}

export class StubMediaImageProvider implements MediaImageProvider {
  readonly testInputs: MediaImageProviderConnectionInput[] = [];
  readonly generateInputs: MediaImageGenerationRequest[] = [];
  private readonly options: StubMediaImageProviderOptions;

  constructor(options: StubMediaImageProviderOptions = {}) {
    this.options = options;
  }

  async testConnection(
    input: MediaImageProviderConnectionInput,
  ): Promise<MediaImageProviderTestResult> {
    this.testInputs.push(input);
    return this.options.testResult ?? { ok: true, message: "连接成功" };
  }

  async generate(input: MediaImageGenerationRequest): Promise<MediaImageGenerationResult> {
    this.generateInputs.push(input);
    if (this.options.generate) return this.options.generate(input);
    return { bytes: new Uint8Array([1, 2, 3]), mediaType: "image/png", seed: input.seed };
  }
}

export interface StubImageProcessorOptions {
  mediaType?: ProcessedImage["mediaType"];
  width?: number;
  height?: number;
  output?: Uint8Array;
  fail?: boolean;
}

export class StubImageProcessor implements ImageProcessor {
  readonly inputs: Uint8Array[] = [];
  private readonly options: StubImageProcessorOptions;

  constructor(options: StubImageProcessorOptions = {}) {
    this.options = options;
  }

  async process(data: Uint8Array): Promise<ProcessedImage> {
    this.inputs.push(data);
    if (this.options.fail) throw new ChatServiceError("invalid_input", "请上传有效的图片");
    return {
      mediaType: this.options.mediaType ?? "image/png",
      width: this.options.width ?? 64,
      height: this.options.height ?? 96,
      data: this.options.output ?? data,
    };
  }
}

export function createFixedClock(start = new Date("2026-11-14T00:00:00.000Z")): Clock & {
  advance: (milliseconds: number) => void;
} {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance: (milliseconds) => {
      current += milliseconds;
    },
  };
}

export function createSequentialIds(prefix = "id"): IdGenerator {
  let count = 0;
  return {
    next: () => {
      count += 1;
      return `${prefix}-${count}`;
    },
  };
}

export class StubPromptComposer implements PromptComposer {
  readonly inputs: PromptComposeInput[] = [];
  private readonly baseSystem: string;
  private readonly templateVersion: string;

  constructor(options: { system?: string; templateVersion?: string } = {}) {
    this.baseSystem = options.system ?? "SYSTEM";
    this.templateVersion = options.templateVersion ?? "test-v1";
  }

  compose(input: PromptComposeInput): CompiledPrompt {
    this.inputs.push(input);
    const history = input.history
      .map((message) => `${message.senderType}:${message.content}`)
      .join("\n");
    const content = history.length > 0 ? `${this.baseSystem}\n${history}` : this.baseSystem;
    const plan = compilePrompt(
      [{ id: "system", priority: 100, minTokens: 1, maxTokens: 500, trim: "drop", content }],
      {
        model: input.model,
        contextWindow: input.contextWindow,
        reservedOutput: input.reservedOutput,
      },
    );
    return {
      system: plan.sections
        .map((section) => section.content)
        .filter((section) => section.length > 0)
        .join("\n\n"),
      plan,
      templateVersion: this.templateVersion,
      attributePlan: EMPTY_ATTRIBUTE_PLAN,
      contextMessages: [...input.history, input.currentMessage],
    };
  }
}

export interface StubLlmBehavior {
  deltas?: string[];
  text?: string;
  error?: Error;
  usage?: LlmUsage;
}

export class StubLlmProvider implements LlmProvider {
  readonly requests: LlmRequest[] = [];
  streamText?: (request: LlmRequest) => Promise<LlmStreamResult>;

  private readonly behavior: StubLlmBehavior;

  constructor(behavior: StubLlmBehavior = {}) {
    this.behavior = behavior;
    if (behavior.deltas) {
      const deltas = behavior.deltas;
      this.streamText = async (request) => {
        this.requests.push(request);
        if (behavior.error) throw behavior.error;
        return {
          textStream: (async function* () {
            for (const delta of deltas) yield delta;
          })(),
          usage: Promise.resolve(behavior.usage ?? DEFAULT_USAGE),
        };
      };
    }
  }

  async generateText(request: LlmRequest): Promise<LlmTextResult> {
    this.requests.push(request);
    if (this.behavior.error) throw this.behavior.error;
    return {
      text: this.behavior.text ?? this.behavior.deltas?.join("") ?? "默认回复",
      usage: this.behavior.usage ?? DEFAULT_USAGE,
    };
  }

  async generateObject(): Promise<never> {
    throw new Error("StubLlmProvider 不支持 generateObject");
  }
}

export interface CoreFixture {
  chatTools: ChatTools;
  repositories: InMemoryRepositories;
  clock: Clock & { advance: (milliseconds: number) => void };
  ids: IdGenerator;
  llm: LlmProvider;
  llmResolver: LlmProviderResolver;
  memoryRetriever: MemoryRetriever;
  traitAdaptations: TraitAdaptationProjector;
  composer: PromptComposer;
  model: ChatModelConfig;
  attributeDefinitions: AttributeDefinition[];
  dialoguePolicyMode: DialoguePolicyMode;
}

export function createCoreFixture(
  overrides: {
    llm?: LlmProvider;
    composer?: PromptComposer;
    chatTools?: ChatTools;
    model?: Partial<ChatModelConfig>;
  } = {},
): CoreFixture {
  const llm = overrides.llm ?? new StubLlmProvider({ deltas: ["你", "好"] });
  return {
    repositories: new InMemoryRepositories(),
    chatTools: overrides.chatTools ?? {
      definitions: async () => [],
      execute: async () => ({ text: "disabled", sources: [], isError: true }),
    },
    clock: createFixedClock(),
    ids: createSequentialIds(),
    llm,
    llmResolver: createStaticLlmResolver(llm),
    memoryRetriever: createMemoryRetrieverStub(),
    traitAdaptations: createTraitAdaptationProjector(),
    dialoguePolicyMode: "direct",
    composer: overrides.composer ?? new StubPromptComposer(),
    model: {
      model: "test-model",
      contextWindow: 8192,
      reservedOutput: 512,
      maxOutputTokens: 256,
      temperature: 0.8,
      ...overrides.model,
    },
    attributeDefinitions: [],
  };
}

export const STUB_COMFY_MAPPING: ComfyMapping = {
  promptNodeId: "6",
  promptInput: "text",
  negativeNodeId: "7",
  negativeInput: "text",
  seedNodeId: "3",
  seedInput: "seed",
  widthNodeId: "5",
  widthInput: "width",
  heightNodeId: "5",
  heightInput: "height",
};

export function createStubMediaProviderConfig(input: {
  id: string;
  userId: string;
  now: Date;
  isActive?: boolean;
}): MediaProviderConfig {
  return {
    id: input.id,
    userId: input.userId,
    name: "测试 ComfyUI",
    kind: "comfyui",
    baseUrl: "http://127.0.0.1:8188",
    apiKeyCiphertext: null,
    apiKeyHint: null,
    workflow: { "6": { class_type: "CLIPTextEncode", inputs: { text: "" } } },
    mapping: STUB_COMFY_MAPPING,
    isActive: input.isActive ?? true,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

export interface MediaGenerationStack {
  mediaGeneration: MediaGenerationService;
  mediaProvider: StubMediaImageProvider;
  processor: StubImageProcessor;
}

export function createMediaGenerationStack(
  fixture: CoreFixture,
  mediaProvider: StubMediaImageProvider = new StubMediaImageProvider(),
): MediaGenerationStack {
  const processor = new StubImageProcessor();
  return {
    mediaProvider,
    processor,
    mediaGeneration: new MediaGenerationService({
      characters: fixture.repositories.characters,
      visualProfiles: fixture.repositories.visualProfiles,
      mediaProviders: fixture.repositories.mediaProviders,
      mediaAssets: fixture.repositories.mediaAssets,
      provider: mediaProvider,
      cipher: createSecretCipher("media-fixture-secret-012345678901234567"),
      processor,
      ids: fixture.ids,
      clock: fixture.clock,
      randomSeed: () => 42,
    }),
  };
}
