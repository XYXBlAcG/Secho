import type { TelegramGatewayRepository, TelegramOutboundMessage } from "@secho/core";
import { and, eq, lte, asc, lt, notExists, min, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DbExecutor } from "./executor.ts";
import {
  telegramGatewayState,
  telegramOutboundMessages,
  telegramUpdateReceipts,
} from "./schema/index.ts";

function toOutbound(row: typeof telegramOutboundMessages.$inferSelect): TelegramOutboundMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    chatId: String(row.chatId),
    kind: row.kind,
    text: row.text,
    stickerFileId: row.stickerFileId,
    replyToMessageId: row.replyToMessageId === null ? null : String(row.replyToMessageId),
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.nextAttemptAt,
    lastError: row.lastError,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
  };
}

export class PostgresTelegramGatewayRepository implements TelegramGatewayRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async claimUpdate(updateId: number, chatId: string): Promise<boolean> {
    const rows = await this.db
      .insert(telegramUpdateReceipts)
      .values({ updateId, chatId: Number(chatId) })
      .onConflictDoNothing()
      .returning({ updateId: telegramUpdateReceipts.updateId });
    return rows.length > 0;
  }

  async getOffset(): Promise<number | null> {
    const rows = await this.db
      .select({ offset: telegramGatewayState.offset })
      .from(telegramGatewayState)
      .where(eq(telegramGatewayState.id, "singleton"))
      .limit(1);
    return rows[0]?.offset ?? null;
  }

  async saveOffset(offset: number): Promise<void> {
    await this.db
      .insert(telegramGatewayState)
      .values({ id: "singleton", offset })
      .onConflictDoUpdate({
        target: telegramGatewayState.id,
        set: { offset, updatedAt: new Date() },
      });
  }

  async enqueueOutbound(message: TelegramOutboundMessage): Promise<void> {
    await this.enqueueOutboundBatch([message]);
  }

  async enqueueOutboundBatch(batch: readonly TelegramOutboundMessage[]): Promise<void> {
    if (!batch.length) return;
    await this.db.transaction(async (tx) => {
      for (const chatId of [...new Set(batch.map((message) => message.chatId))].sort())
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`telegram-outbound/${chatId}`}, 0))`,
        );
      await tx.insert(telegramOutboundMessages).values(
        batch.map((message) => ({
          id: message.id,
          conversationId: message.conversationId ?? null,
          chatId: Number(message.chatId),
          kind: message.kind,
          text: message.text,
          stickerFileId: message.stickerFileId,
          replyToMessageId:
            message.replyToMessageId === null ? null : Number(message.replyToMessageId),
          nextAttemptAt: message.nextAttemptAt,
          createdAt: message.createdAt,
        })),
      );
    });
  }

  private pendingHeads() {
    const earlier = alias(telegramOutboundMessages, "earlier_outbound");
    return and(
      eq(telegramOutboundMessages.status, "pending"),
      notExists(
        this.db
          .select({ id: earlier.id })
          .from(earlier)
          .where(
            and(
              eq(earlier.chatId, telegramOutboundMessages.chatId),
              eq(earlier.status, "pending"),
              lt(earlier.queueSequence, telegramOutboundMessages.queueSequence),
            ),
          ),
      ),
    );
  }

  async listPendingOutbound(limit: number, now: Date): Promise<TelegramOutboundMessage[]> {
    const rows = await this.db
      .select()
      .from(telegramOutboundMessages)
      .where(and(this.pendingHeads(), lte(telegramOutboundMessages.nextAttemptAt, now)))
      .orderBy(asc(telegramOutboundMessages.queueSequence))
      .limit(limit);
    return rows.map(toOutbound);
  }

  async nextPendingOutboundAt(): Promise<Date | null> {
    const rows = await this.db
      .select({ at: min(telegramOutboundMessages.nextAttemptAt) })
      .from(telegramOutboundMessages)
      .where(this.pendingHeads());
    return rows[0]?.at ?? null;
  }

  async markOutboundSent(id: string, sentAt: Date): Promise<void> {
    await this.db
      .update(telegramOutboundMessages)
      .set({ status: "sent", sentAt, lastError: null })
      .where(eq(telegramOutboundMessages.id, id));
  }

  async markOutboundFailed(
    id: string,
    attempts: number,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<void> {
    await this.db
      .update(telegramOutboundMessages)
      .set({ attempts, nextAttemptAt, lastError, status: "pending" })
      .where(eq(telegramOutboundMessages.id, id));
  }

  async markOutboundDead(id: string, attempts: number, lastError: string): Promise<void> {
    await this.db
      .update(telegramOutboundMessages)
      .set({ status: "failed", attempts, lastError })
      .where(eq(telegramOutboundMessages.id, id));
  }
}
