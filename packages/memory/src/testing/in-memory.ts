import type {
  ChatMode,
  LlmProvider,
  LlmRequest,
  LlmTextResult,
  LlmUsage,
  MemoryRealm,
} from "@secho/contracts";
import type {
  CharacterRecord,
  CharacterRepository,
  CharacterVersion,
  Clock,
  Conversation,
  ConversationRepository,
  ConversationWithLastMessage,
  CreateConversationRecord,
  IdGenerator,
  Memory,
  MemoryDerivation,
  MemoryDerivationRepository,
  MemoryDraft,
  MemoryExtractionRun,
  MemoryExtractionRunRepository,
  MemoryQuery,
  MemoryRepository,
  MemoryUpdatePatch,
  Message,
  MessageRepository,
  ProfileReview,
  ProfileReviewRepository,
  RecentlyActiveConversation,
} from "@secho/core";

const DEFAULT_USAGE: LlmUsage = {
  inputTokens: 10,
  outputTokens: 5,
  totalTokens: 15,
  latencyMs: 5,
};

export class InMemoryConversationRepository implements ConversationRepository {
  readonly items: Conversation[] = [];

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
    return this.items
      .filter((conversation) => conversation.ownerId === ownerId)
      .map((conversation) => ({ ...conversation, lastMessage: null }));
  }

  async listRecentlyActive(limit: number, mode?: ChatMode): Promise<RecentlyActiveConversation[]> {
    const latest = new Map<string, Conversation>();
    for (const conversation of this.items) {
      if (mode !== undefined && conversation.mode !== mode) continue;
      const key = `${conversation.ownerId}:${conversation.characterId}`;
      const existing = latest.get(key);
      if (existing === undefined || conversation.createdAt > existing.createdAt)
        latest.set(key, conversation);
    }
    return [...latest.values()]
      .sort(
        (left, right) =>
          right.createdAt.getTime() - left.createdAt.getTime() || left.id.localeCompare(right.id),
      )
      .slice(0, limit)
      .map((conversation) => ({
        ownerId: conversation.ownerId,
        characterId: conversation.characterId,
        conversationId: conversation.id,
        lastMessageAt: null,
      }));
  }

  async setActiveLeaf(conversationId: string, messageId: string): Promise<void> {
    const conversation = this.require(conversationId);
    conversation.activeLeafMessageId = messageId;
  }

  async setMemoryCursor(conversationId: string, messageId: string | null): Promise<void> {
    const conversation = this.require(conversationId);
    conversation.memoryCursorMessageId = messageId;
  }

  private require(conversationId: string): Conversation {
    const conversation = this.items.find((item) => item.id === conversationId);
    if (!conversation) throw new Error(`conversation ${conversationId} 不存在`);
    return conversation;
  }
}

export class InMemoryMessageRepository implements MessageRepository {
  readonly items: Message[] = [];
  readonly mediaLinks = new Map<string, string[]>();

  async findByInputKey(inputKey: string): Promise<Message | null> {
    return this.items.find((m) => m.inputKey === inputKey) ?? null;
  }
  async setRoleState(messageId: string, state: NonNullable<Message["roleState"]>): Promise<void> {
    const message = await this.findById(messageId);
    if (message) message.roleState = structuredClone(state);
  }

  async insert(message: Message): Promise<void> {
    this.items.push({ ...message });
  }

  async linkMedia(messageId: string, assetIds: readonly string[]): Promise<void> {
    const linked = this.mediaLinks.get(messageId) ?? [];
    for (const assetId of assetIds) if (!linked.includes(assetId)) linked.push(assetId);
    this.mediaLinks.set(messageId, linked);
  }

  async findById(id: string): Promise<Message | null> {
    return this.items.find((message) => message.id === id) ?? null;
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
    return path;
  }

  async listSiblings(conversationId: string, parentId: string | null): Promise<Message[]> {
    return this.items.filter(
      (message) =>
        message.conversationId === conversationId &&
        (message.parentId ?? null) === (parentId ?? null),
    );
  }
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

export class StubLlmProvider implements LlmProvider {
  readonly requests: LlmRequest[] = [];
  text: string;
  error: Error | null;

  constructor(text: string, error: Error | null = null) {
    this.text = text;
    this.error = error;
  }

  async generateText(request: LlmRequest): Promise<LlmTextResult> {
    this.requests.push(request);
    if (this.error) throw this.error;
    return { text: this.text, usage: DEFAULT_USAGE };
  }

  async generateObject(): Promise<never> {
    throw new Error("StubLlmProvider 不支持 generateObject");
  }
}

export function createFixedClock(start = new Date("2026-02-15T00:00:00.000Z")): Clock {
  return { now: () => new Date(start.getTime()) };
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

export function createCharacterRecord(
  id: string,
  ownerId: string,
  createdAt: Date,
  name = "小夏",
): CharacterRecord {
  const currentVersion: CharacterVersion = {
    id: `${id}-version-1`,
    characterId: id,
    version: 1,
    core: {
      description: `${name}的角色设定`,
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
    profile: null,
    attributeWeights: {},
    sourceCard: {},
    createdAt,
  };
  return {
    id,
    ownerId,
    name,
    nickname: null,
    visibility: "private",
    personaFrozen: false,
    currentVersionId: currentVersion.id,
    currentVersion,
    createdAt,
  };
}

export class InMemoryCharacterRepository implements Pick<CharacterRepository, "findById"> {
  readonly items: CharacterRecord[] = [];

  insert(character: CharacterRecord): CharacterRecord {
    this.items.push(character);
    return character;
  }

  async findById(id: string): Promise<CharacterRecord | null> {
    return this.items.find((character) => character.id === id) ?? null;
  }
}

export class InMemoryProfileReviewRepository implements ProfileReviewRepository {
  readonly items: ProfileReview[] = [];

  async insert(review: ProfileReview): Promise<ProfileReview> {
    this.items.push({ ...review });
    return review;
  }

  async findById(reviewId: string): Promise<ProfileReview | null> {
    return this.items.find((review) => review.id === reviewId) ?? null;
  }

  async listPending(userId: string, characterId: string): Promise<ProfileReview[]> {
    return this.items.filter(
      (review) =>
        review.userId === userId &&
        review.characterId === characterId &&
        review.status === "pending" &&
        review.invalidatedAt === null,
    );
  }

  async updateStatus(
    reviewId: string,
    status: ProfileReview["status"],
    reviewedAt: Date,
  ): Promise<ProfileReview> {
    const index = this.items.findIndex((review) => review.id === reviewId);
    const current = this.items[index];
    if (!current) throw new Error(`profile review ${reviewId} 不存在`);
    const next: ProfileReview = { ...current, status, reviewedAt };
    this.items[index] = next;
    return next;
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
