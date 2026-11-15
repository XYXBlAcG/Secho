import type { TelegramGatewayRepository, TelegramOutboundMessage } from "@secho/core";
import { and, eq, lte, asc } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import {
  telegramGatewayState,
  telegramOutboundMessages,
  telegramUpdateReceipts,
} from "./schema/index.ts";

function toOutbound(row: typeof telegramOutboundMessages.$inferSelect): TelegramOutboundMessage {
  return {
    id: row.id,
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
    await this.db.insert(telegramOutboundMessages).values({
      id: message.id,
      chatId: Number(message.chatId),
      kind: message.kind,
      text: message.text,
      stickerFileId: message.stickerFileId,
      replyToMessageId: message.replyToMessageId === null ? null : Number(message.replyToMessageId),
      nextAttemptAt: message.nextAttemptAt,
      createdAt: message.createdAt,
    });
  }

  async listPendingOutbound(limit: number, now: Date): Promise<TelegramOutboundMessage[]> {
    const rows = await this.db
      .select()
      .from(telegramOutboundMessages)
      .where(
        and(
          eq(telegramOutboundMessages.status, "pending"),
          lte(telegramOutboundMessages.nextAttemptAt, now),
        ),
      )
      .orderBy(asc(telegramOutboundMessages.createdAt))
      .limit(limit);
    return rows.map(toOutbound);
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
}
