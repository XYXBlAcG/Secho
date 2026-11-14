import type { LlmProvider, LlmRequest, LlmTextResult, LlmUsage } from "@secho/contracts";
import type {
  Clock,
  Conversation,
  ConversationRepository,
  CreateConversationRecord,
  IdGenerator,
  Memory,
  MemoryDraft,
  MemoryQuery,
  MemoryRepository,
  Message,
  MessageRepository,
} from "@secho/core";

const DEFAULT_USAGE: LlmUsage = {
  inputTokens: 10,
  outputTokens: 5,
  totalTokens: 15,
  latencyMs: 5,
};

export class InMemoryConversationRepository implements ConversationRepository {
  readonly items: Conversation[] = [];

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

  async listByOwner(ownerId: string): Promise<Conversation[]> {
    return this.items.filter((conversation) => conversation.ownerId === ownerId);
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

  async insert(message: Message): Promise<void> {
    this.items.push({ ...message });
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
    dedupeKey: string,
  ): Promise<Memory | null> {
    return (
      this.items.find(
        (item) =>
          item.userId === userId &&
          item.characterId === characterId &&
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
          (query.kinds === undefined || query.kinds.includes(item.kind)),
      )
      .slice(0, query.limit ?? 500);
  }

  async update(
    memoryId: string,
    patch: {
      content?: string;
      importance?: number;
      status?: Memory["status"];
      dedupeKey?: string;
      embedding?: number[] | null;
    },
    updatedAt: Date,
  ): Promise<Memory> {
    const index = this.items.findIndex((item) => item.id === memoryId);
    const current = this.items[index];
    if (!current) throw new Error(`memory ${memoryId} 不存在`);
    const next: Memory = {
      ...current,
      ...(patch.content === undefined ? {} : { content: patch.content }),
      ...(patch.importance === undefined ? {} : { importance: patch.importance }),
      ...(patch.status === undefined ? {} : { status: patch.status }),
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
