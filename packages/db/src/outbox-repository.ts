import type { OutboxEvent, OutboxRepository } from "@secho/core";
import { asc, eq, inArray } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { outbox } from "./schema/index.ts";

type OutboxRow = typeof outbox.$inferSelect;

function toOutboxEvent(row: OutboxRow): OutboxEvent {
  return {
    id: row.id,
    type: row.type,
    payload: row.payload,
    status: row.status,
    createdAt: row.createdAt,
    dispatchedAt: row.dispatchedAt,
  };
}

export class PostgresOutboxRepository implements OutboxRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(event: {
    id: string;
    type: string;
    payload: Record<string, unknown>;
    createdAt: Date;
  }): Promise<void> {
    await this.db.insert(outbox).values({
      id: event.id,
      conversationId:
        typeof event.payload.conversationId === "string" ? event.payload.conversationId : null,
      type: event.type,
      payload: event.payload,
      createdAt: event.createdAt,
    });
  }

  async listPending(limit: number): Promise<OutboxEvent[]> {
    const rows = await this.db
      .select()
      .from(outbox)
      .where(eq(outbox.status, "pending"))
      .orderBy(asc(outbox.createdAt))
      .limit(limit);
    return rows.map(toOutboxEvent);
  }

  async markDispatched(ids: string[], at: Date): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .update(outbox)
      .set({ status: "dispatched", dispatchedAt: at })
      .where(inArray(outbox.id, ids));
  }
}
