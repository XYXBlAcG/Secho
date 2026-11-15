import type { ConversationTurnLock } from "@secho/core";
import { sql } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";

export class PostgresConversationTurnLock implements ConversationTurnLock {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async acquire(input: {
    conversationId: string;
    holder: string;
    now: Date;
    ttlMs: number;
  }): Promise<string | null> {
    const token = crypto.randomUUID();
    const expiresAt = new Date(input.now.getTime() + input.ttlMs);
    const result = await this.db.execute(sql`
      insert into conversation_turns (conversation_id, token, holder, acquired_at, expires_at)
      values (${input.conversationId}, ${token}, ${input.holder}, ${input.now}, ${expiresAt})
      on conflict (conversation_id) do update
        set token = excluded.token,
            holder = excluded.holder,
            acquired_at = excluded.acquired_at,
            expires_at = excluded.expires_at
        where conversation_turns.expires_at <= ${input.now}
      returning token
    `);
    const rows = (result as unknown as { rows?: Array<{ token: string }> }).rows ?? [];
    return rows[0]?.token === token ? token : null;
  }

  async release(conversationId: string, token: string): Promise<void> {
    await this.db.execute(sql`
      delete from conversation_turns
      where conversation_id = ${conversationId} and token = ${token}
    `);
  }
}
