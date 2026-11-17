import type {
  Memory,
  MemoryDraft,
  MemoryQuery,
  MemoryRepository,
  MemoryUpdatePatch,
} from "@secho/core";
import type { MemoryRealm } from "@secho/contracts";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { memories } from "./schema/index.ts";

type MemoryRow = typeof memories.$inferSelect;

function toMemory(row: MemoryRow): Memory {
  return {
    id: row.id,
    userId: row.userId,
    characterId: row.characterId,
    conversationId: row.conversationId,
    realm: row.realm,
    scope: row.scope,
    kind: row.kind,
    content: row.content,
    importance: row.importance,
    confidence: row.confidence,
    sensitivity: row.sensitivity,
    status: row.status,
    sourceMessageIds: row.sourceMessageIds,
    extractorVersion: row.extractorVersion,
    dedupeKey: row.dedupeKey,
    embedding: row.embedding,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastAccessedAt: row.lastAccessedAt,
  };
}

export class PostgresMemoryRepository implements MemoryRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(memory: MemoryDraft): Promise<Memory> {
    const rows = await this.db
      .insert(memories)
      .values({
        id: memory.id,
        userId: memory.userId,
        characterId: memory.characterId,
        conversationId: memory.conversationId,
        realm: memory.realm,
        scope: memory.scope,
        kind: memory.kind,
        content: memory.content,
        importance: memory.importance,
        confidence: memory.confidence,
        sensitivity: memory.sensitivity,
        sourceMessageIds: memory.sourceMessageIds,
        extractorVersion: memory.extractorVersion,
        dedupeKey: memory.dedupeKey,
        embedding: memory.embedding,
        createdAt: memory.createdAt,
        updatedAt: memory.updatedAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存记忆失败");
    return toMemory(row);
  }

  async findById(memoryId: string): Promise<Memory | null> {
    const rows = await this.db.select().from(memories).where(eq(memories.id, memoryId)).limit(1);
    const row = rows[0];
    return row ? toMemory(row) : null;
  }

  async findByDedupeKey(
    userId: string,
    characterId: string,
    realm: MemoryRealm,
    dedupeKey: string,
  ): Promise<Memory | null> {
    const rows = await this.db
      .select()
      .from(memories)
      .where(
        and(
          eq(memories.userId, userId),
          eq(memories.characterId, characterId),
          eq(memories.realm, realm),
          eq(memories.dedupeKey, dedupeKey),
          eq(memories.status, "active"),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toMemory(row) : null;
  }

  async list(query: MemoryQuery): Promise<Memory[]> {
    const conditions = [
      eq(memories.userId, query.userId),
      eq(memories.characterId, query.characterId),
      inArray(memories.status, query.statuses ?? ["active"]),
    ];
    if (query.kinds !== undefined) conditions.push(inArray(memories.kind, query.kinds));
    if (query.realms !== undefined) conditions.push(inArray(memories.realm, query.realms));
    const visibleInConversation =
      query.visibleInConversationId === undefined
        ? undefined
        : or(
            ne(memories.scope, "conversation"),
            eq(memories.conversationId, query.visibleInConversationId),
          );
    if (visibleInConversation !== undefined) conditions.push(visibleInConversation);
    const rows = await this.db
      .select()
      .from(memories)
      .where(and(...conditions))
      .orderBy(desc(memories.updatedAt))
      .limit(Math.min(query.limit ?? 100, 500));
    return rows.map(toMemory);
  }

  async update(memoryId: string, patch: MemoryUpdatePatch, updatedAt: Date): Promise<Memory> {
    const rows = await this.db
      .update(memories)
      .set({
        ...(patch.content === undefined ? {} : { content: patch.content }),
        ...(patch.importance === undefined ? {} : { importance: patch.importance }),
        ...(patch.status === undefined ? {} : { status: patch.status }),
        ...(patch.realm === undefined ? {} : { realm: patch.realm }),
        ...(patch.dedupeKey === undefined ? {} : { dedupeKey: patch.dedupeKey }),
        ...(patch.embedding === undefined ? {} : { embedding: patch.embedding }),
        updatedAt,
      })
      .where(eq(memories.id, memoryId))
      .returning();
    const row = rows[0];
    if (!row) throw new Error(`memory ${memoryId} 不存在`);
    return toMemory(row);
  }

  async touchAccessed(memoryIds: string[], at: Date): Promise<void> {
    if (memoryIds.length === 0) return;
    await this.db
      .update(memories)
      .set({ lastAccessedAt: at })
      .where(inArray(memories.id, memoryIds));
  }
}
