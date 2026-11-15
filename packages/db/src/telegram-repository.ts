import type {
  RedeemBindCodeInput,
  TelegramBindCode,
  TelegramBotSettingsRecord,
  TelegramLink,
  TelegramRepository,
} from "@secho/core";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { telegramBindCodes, telegramBotSettings, telegramLinks } from "./schema/index.ts";

function toSettingsRecord(row: typeof telegramBotSettings.$inferSelect): TelegramBotSettingsRecord {
  return {
    id: row.id,
    tokenCiphertext: row.tokenCiphertext,
    tokenHint: row.tokenHint,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

function toLink(row: typeof telegramLinks.$inferSelect): TelegramLink {
  return {
    id: row.id,
    userId: row.userId,
    chatId: row.chatId.toString(),
    username: row.username,
    status: row.status,
    activeConversationId: row.activeConversationId,
    linkedAt: row.linkedAt,
    revokedAt: row.revokedAt,
  };
}

function toBindCode(row: typeof telegramBindCodes.$inferSelect): TelegramBindCode {
  return {
    code: row.code,
    userId: row.userId,
    expiresAt: row.expiresAt,
    usedAt: row.usedAt,
    createdAt: row.createdAt,
  };
}

export class PostgresTelegramRepository implements TelegramRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async findSettings(): Promise<TelegramBotSettingsRecord | null> {
    const rows = await this.db
      .select()
      .from(telegramBotSettings)
      .where(eq(telegramBotSettings.id, "singleton"))
      .limit(1);
    const row = rows[0];
    return row === undefined ? null : toSettingsRecord(row);
  }

  async upsertSettings(record: TelegramBotSettingsRecord): Promise<TelegramBotSettingsRecord> {
    const rows = await this.db
      .insert(telegramBotSettings)
      .values({
        id: record.id,
        tokenCiphertext: record.tokenCiphertext,
        tokenHint: record.tokenHint,
        updatedBy: record.updatedBy,
        updatedAt: record.updatedAt,
      })
      .onConflictDoUpdate({
        target: telegramBotSettings.id,
        set: {
          tokenCiphertext: record.tokenCiphertext,
          tokenHint: record.tokenHint,
          updatedBy: record.updatedBy,
          updatedAt: record.updatedAt,
        },
      })
      .returning();
    const row = rows[0];
    if (row === undefined) throw new Error("保存 Telegram Bot 设置失败");
    return toSettingsRecord(row);
  }

  async deleteSettings(): Promise<void> {
    await this.db.delete(telegramBotSettings).where(eq(telegramBotSettings.id, "singleton"));
  }

  async findLinkByChatId(chatId: string): Promise<TelegramLink | null> {
    const rows = await this.db
      .select()
      .from(telegramLinks)
      .where(eq(telegramLinks.chatId, BigInt(chatId)))
      .limit(1);
    const row = rows[0];
    return row === undefined ? null : toLink(row);
  }

  async setActiveConversation(
    linkId: string,
    conversationId: string | null,
  ): Promise<TelegramLink | null> {
    const rows = await this.db
      .update(telegramLinks)
      .set({ activeConversationId: conversationId })
      .where(eq(telegramLinks.id, linkId))
      .returning();
    const row = rows[0];
    return row === undefined ? null : toLink(row);
  }

  async listLinksByUser(userId: string): Promise<TelegramLink[]> {
    const rows = await this.db
      .select()
      .from(telegramLinks)
      .where(eq(telegramLinks.userId, userId))
      .orderBy(desc(telegramLinks.linkedAt));
    return rows.map(toLink);
  }

  async findActiveBindCode(userId: string, now: Date): Promise<TelegramBindCode | null> {
    const rows = await this.db
      .select()
      .from(telegramBindCodes)
      .where(
        and(
          eq(telegramBindCodes.userId, userId),
          isNull(telegramBindCodes.usedAt),
          gt(telegramBindCodes.expiresAt, now),
        ),
      )
      .orderBy(desc(telegramBindCodes.createdAt))
      .limit(1);
    const row = rows[0];
    return row === undefined ? null : toBindCode(row);
  }

  async findBindCode(code: string): Promise<TelegramBindCode | null> {
    const rows = await this.db
      .select()
      .from(telegramBindCodes)
      .where(eq(telegramBindCodes.code, code))
      .limit(1);
    const row = rows[0];
    return row === undefined ? null : toBindCode(row);
  }

  async createBindCode(record: TelegramBindCode): Promise<boolean> {
    const rows = await this.db
      .insert(telegramBindCodes)
      .values({
        code: record.code,
        userId: record.userId,
        expiresAt: record.expiresAt,
        usedAt: record.usedAt,
        createdAt: record.createdAt,
      })
      .onConflictDoNothing()
      .returning({ code: telegramBindCodes.code });
    return rows.length > 0;
  }

  async redeemBindCode(input: RedeemBindCodeInput): Promise<TelegramLink | null> {
    return this.db.transaction(async (tx) => {
      const redeemed = await tx
        .update(telegramBindCodes)
        .set({ usedAt: input.now })
        .where(
          and(
            eq(telegramBindCodes.code, input.code),
            eq(telegramBindCodes.userId, input.link.userId),
            isNull(telegramBindCodes.usedAt),
            gt(telegramBindCodes.expiresAt, input.now),
          ),
        )
        .returning({ code: telegramBindCodes.code });
      if (redeemed.length === 0) return null;
      await tx.insert(telegramLinks).values({
        id: input.link.id,
        userId: input.link.userId,
        chatId: BigInt(input.link.chatId),
        username: input.link.username,
        status: input.link.status,
        linkedAt: input.link.linkedAt,
        revokedAt: input.link.revokedAt,
      });
      return input.link;
    });
  }

  async revokeLink(userId: string, linkId: string, revokedAt: Date): Promise<TelegramLink | null> {
    const rows = await this.db
      .update(telegramLinks)
      .set({ status: "revoked", revokedAt })
      .where(
        and(
          eq(telegramLinks.id, linkId),
          eq(telegramLinks.userId, userId),
          eq(telegramLinks.status, "active"),
        ),
      )
      .returning();
    const row = rows[0];
    return row === undefined ? null : toLink(row);
  }
}
