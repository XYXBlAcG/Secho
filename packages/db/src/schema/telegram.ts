import { bigint, index, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { conversations } from "./conversations.ts";

export const telegramBotSettings = pgTable("telegram_bot_settings", {
  id: text("id").primaryKey(),
  tokenCiphertext: text("token_ciphertext").notNull(),
  tokenHint: text("token_hint").notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const telegramLinks = pgTable(
  "telegram_links",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chatId: bigint("chat_id", { mode: "bigint" }).notNull().unique(),
    username: text("username"),
    status: text("status", { enum: ["active", "revoked"] })
      .default("active")
      .notNull(),
    activeConversationId: uuid("active_conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    linkedAt: timestamp("linked_at", { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("idx_telegram_links_user_id_status").on(table.userId, table.status)],
);

export const telegramBindCodes = pgTable("telegram_bind_codes", {
  code: text("code").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const telegramUpdateReceipts = pgTable(
  "telegram_update_receipts",
  {
    updateId: bigint("update_id", { mode: "number" }).primaryKey(),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [index("idx_telegram_update_receipts_chat").on(table.chatId, table.receivedAt)],
);

export const telegramGatewayState = pgTable("telegram_gateway_state", {
  id: text("id").primaryKey(),
  offset: bigint("offset", { mode: "number" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const telegramOutboundMessages = pgTable(
  "telegram_outbound_messages",
  {
    id: uuid("id").primaryKey(),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    kind: text("kind", { enum: ["text", "sticker"] })
      .default("text")
      .notNull(),
    text: text("text").notNull(),
    stickerFileId: text("sticker_file_id"),
    replyToMessageId: bigint("reply_to_message_id", { mode: "number" }),
    status: text("status", { enum: ["pending", "sent", "failed"] })
      .default("pending")
      .notNull(),
    attempts: smallint("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_telegram_outbound_status_next").on(
      table.status,
      table.nextAttemptAt,
      table.createdAt,
    ),
    index("idx_telegram_outbound_chat").on(table.chatId, table.createdAt),
  ],
);

export const conversationTurns = pgTable("conversation_turns", {
  conversationId: uuid("conversation_id")
    .primaryKey()
    .references(() => conversations.id, { onDelete: "cascade" }),
  token: text("token").notNull(),
  holder: text("holder").notNull(),
  acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
