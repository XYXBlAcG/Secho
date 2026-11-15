import type { MemoryExtractionRun, MemoryExtractionRunRepository } from "@secho/core";
import { and, eq, sql } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { memoryExtractionRuns } from "./schema/index.ts";

function toRun(row: typeof memoryExtractionRuns.$inferSelect): MemoryExtractionRun {
  return {
    id: row.id,
    conversationId: row.conversationId,
    userId: row.userId,
    characterId: row.characterId,
    windowStartMessageId: row.windowStartMessageId,
    windowEndMessageId: row.windowEndMessageId,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    createdAt: row.createdAt,
    appliedAt: row.appliedAt,
  };
}

export class PostgresMemoryExtractionRunRepository implements MemoryExtractionRunRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(run: MemoryExtractionRun): Promise<MemoryExtractionRun> {
    const rows = await this.db
      .insert(memoryExtractionRuns)
      .values({
        id: run.id,
        conversationId: run.conversationId,
        userId: run.userId,
        characterId: run.characterId,
        windowStartMessageId: run.windowStartMessageId,
        windowEndMessageId: run.windowEndMessageId,
        payload: run.payload,
        status: run.status,
        attempts: run.attempts,
        createdAt: run.createdAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("创建记忆抽取处理单元失败");
    return toRun(row);
  }

  async findById(runId: string): Promise<MemoryExtractionRun | null> {
    const rows = await this.db
      .select()
      .from(memoryExtractionRuns)
      .where(eq(memoryExtractionRuns.id, runId))
      .limit(1);
    const row = rows[0];
    return row ? toRun(row) : null;
  }

  async findPendingByConversation(conversationId: string): Promise<MemoryExtractionRun[]> {
    const rows = await this.db
      .select()
      .from(memoryExtractionRuns)
      .where(
        and(
          eq(memoryExtractionRuns.conversationId, conversationId),
          eq(memoryExtractionRuns.status, "pending"),
        ),
      )
      .orderBy(memoryExtractionRuns.createdAt);
    return rows.map(toRun);
  }

  async markApplied(runId: string, appliedAt: Date): Promise<MemoryExtractionRun | null> {
    const rows = await this.db
      .update(memoryExtractionRuns)
      .set({ status: "applied", appliedAt })
      .where(and(eq(memoryExtractionRuns.id, runId), eq(memoryExtractionRuns.status, "pending")))
      .returning();
    const row = rows[0];
    return row ? toRun(row) : null;
  }

  async incrementAttempts(runId: string): Promise<void> {
    await this.db.execute(
      sql`update memory_extraction_runs set attempts = attempts + 1 where id = ${runId}`,
    );
  }
}
