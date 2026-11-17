import type { ChatTurn, ChatTurnRepository } from "@secho/core";
import { and, asc, eq, lte, or, isNull } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { chatTurns } from "./schema/index.ts";

export class PostgresChatTurnRepository implements ChatTurnRepository {
  private readonly db: DbExecutor;
  constructor(db: DbExecutor) {
    this.db = db;
  }

  async find(conversationId: string): Promise<ChatTurn | null> {
    const [row] = await this.db
      .select()
      .from(chatTurns)
      .where(eq(chatTurns.conversationId, conversationId));
    return row ?? null;
  }

  async save(turn: ChatTurn): Promise<void> {
    await this.db
      .insert(chatTurns)
      .values(turn)
      .onConflictDoUpdate({ target: chatTurns.conversationId, set: turn });
  }

  async listDue(now: Date, limit: number): Promise<ChatTurn[]> {
    return this.db
      .select()
      .from(chatTurns)
      .where(
        or(
          and(
            eq(chatTurns.status, "pending"),
            lte(chatTurns.dueAt, now),
            or(isNull(chatTurns.leaseUntil), lte(chatTurns.leaseUntil, now)),
          ),
          and(eq(chatTurns.status, "generating"), lte(chatTurns.leaseUntil, now)),
        ),
      )
      .orderBy(asc(chatTurns.dueAt))
      .limit(limit);
  }
}
