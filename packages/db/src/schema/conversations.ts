import type {
  WebSource,
  GenerationTrace,
  RoleState,
  AttributePlan,
  DialoguePolicy,
  PromptPlan,
} from "@secho/contracts";
import type { PromptTokenCounts } from "@secho/core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { characterVersions, characters } from "./characters.ts";
import { proactiveTriggers } from "./proactive.ts";

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    characterVersionId: uuid("character_version_id")
      .notNull()
      .references(() => characterVersions.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["chat"] })
      .default("chat")
      .notNull(),
    mode: text("mode", { enum: ["companion", "stage", "work"] })
      .default("companion")
      .notNull(),
    title: text("title"),
    settings: jsonb("settings").$type<Record<string, unknown>>().default({}).notNull(),
    activeLeafMessageId: uuid("active_leaf_message_id"),
    memoryCursorMessageId: uuid("memory_cursor_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_conversations_owner_id_created_at").on(table.ownerId, table.createdAt)],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => messages.id, {
      onDelete: "no action",
    }),
    senderType: text("sender_type", { enum: ["user", "character", "system"] }).notNull(),
    senderId: text("sender_id").notNull(),
    content: text("content").notNull(),
    inputKey: text("input_key").unique(),
    roleState: jsonb("role_state").$type<RoleState>(),
    stickerIntents: jsonb("sticker_intents").$type<string[]>().default([]).notNull(),
    sources: jsonb("sources").$type<WebSource[]>().default([]).notNull(),
    visibility: text("visibility", { enum: ["public", "private"] })
      .default("public")
      .notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    promptSnapshotId: uuid("prompt_snapshot_id"),
    proactiveTriggerId: uuid("proactive_trigger_id").references(
      (): AnyPgColumn => proactiveTriggers.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_messages_conversation_id_created_at").on(table.conversationId, table.createdAt),
  ],
);

export const loreEntries = pgTable(
  "lore_entries",
  {
    id: uuid("id").primaryKey(),
    characterVersionId: uuid("character_version_id")
      .notNull()
      .references(() => characterVersions.id, { onDelete: "cascade" }),
    keys: jsonb("keys").$type<string[]>().default([]).notNull(),
    secondaryKeys: jsonb("secondary_keys").$type<string[]>().default([]).notNull(),
    content: text("content").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    constant: boolean("constant").default(false).notNull(),
    selective: boolean("selective").default(false).notNull(),
    insertionOrder: integer("insertion_order").default(0).notNull(),
    position: text("position", { enum: ["before_char", "after_char", "at_depth"] })
      .default("before_char")
      .notNull(),
    caseSensitive: boolean("case_sensitive").default(false).notNull(),
    name: text("name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_lore_entries_character_version_id").on(table.characterVersionId)],
);

export const promptSnapshots = pgTable(
  "prompt_snapshots",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id"),
    trace: jsonb("trace").$type<GenerationTrace[]>().default([]).notNull(),
    model: text("model").notNull(),
    templateVersion: text("template_version").notNull(),
    plan: jsonb("plan").$type<PromptPlan>().notNull(),
    attributePlan: jsonb("attribute_plan").$type<AttributePlan>(),
    policy: jsonb("policy").$type<DialoguePolicy>(),
    memoryIds: jsonb("memory_ids").$type<string[]>().default([]).notNull(),
    tokenCounts: jsonb("token_counts").$type<PromptTokenCounts>().notNull(),
    hash: text("hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_prompt_snapshots_conversation_id_created_at").on(
      table.conversationId,
      table.createdAt,
    ),
  ],
);

export const usageEvents = pgTable(
  "usage_events",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["chat"] }).notNull(),
    model: text("model").notNull(),
    estimated: boolean("estimated").notNull().default(false),
    inputTokens: integer("input_tokens").default(0).notNull(),
    outputTokens: integer("output_tokens").default(0).notNull(),
    latencyMs: integer("latency_ms").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_usage_events_user_id_created_at").on(table.userId, table.createdAt)],
);

export const outbox = pgTable(
  "outbox",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "cascade",
    }),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().default({}).notNull(),
    status: text("status", { enum: ["pending", "dispatched", "failed"] })
      .default("pending")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_outbox_status_created_at").on(table.status, table.createdAt),
    index("idx_outbox_conversation").on(table.conversationId),
  ],
);

export const userCharacterAddresses = pgTable(
  "user_character_addresses",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.characterId] })],
);

export const chatTurns = pgTable(
  "chat_turns",
  {
    conversationId: uuid("conversation_id")
      .primaryKey()
      .references(() => conversations.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    leafMessageId: uuid("leaf_message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: ["web", "telegram"] }).notNull(),
    telegramChatId: text("telegram_chat_id"),
    firstReceivedAt: timestamp("first_received_at", { withTimezone: true }).notNull(),
    lastReceivedAt: timestamp("last_received_at", { withTimezone: true }).notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    status: text("status", { enum: ["pending", "generating", "idle", "failed"] }).notNull(),
    interruptions: integer("interruptions").notNull().default(0),
    error: text("error"),
  },
  (table) => [index("idx_chat_turns_due").on(table.status, table.dueAt)],
);
