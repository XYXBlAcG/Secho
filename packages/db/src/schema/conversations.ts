import type { AttributePlan, PromptPlan } from "@secho/contracts";
import type { PromptTokenCounts } from "@secho/core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { characterVersions, characters } from "./characters.ts";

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
      .references(() => characterVersions.id, { onDelete: "restrict" }),
    type: text("type", { enum: ["chat"] })
      .default("chat")
      .notNull(),
    mode: text("mode", { enum: ["companion", "stage", "work"] })
      .default("companion")
      .notNull(),
    title: text("title"),
    settings: jsonb("settings").$type<Record<string, unknown>>().default({}).notNull(),
    activeLeafMessageId: uuid("active_leaf_message_id"),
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
    visibility: text("visibility", { enum: ["public", "private"] })
      .default("public")
      .notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    promptSnapshotId: uuid("prompt_snapshot_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_messages_conversation_id_created_at").on(table.conversationId, table.createdAt),
  ],
);

export const promptSnapshots = pgTable(
  "prompt_snapshots",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id"),
    model: text("model").notNull(),
    templateVersion: text("template_version").notNull(),
    plan: jsonb("plan").$type<PromptPlan>().notNull(),
    attributePlan: jsonb("attribute_plan").$type<AttributePlan>(),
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
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().default({}).notNull(),
    status: text("status", { enum: ["pending", "dispatched", "failed"] })
      .default("pending")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
  },
  (table) => [index("idx_outbox_status_created_at").on(table.status, table.createdAt)],
);
