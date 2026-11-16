import type {
  ProactiveFeedbackRating,
  ProactiveFrequency,
  ProactiveTriggerKind,
  ProactiveTriggerStatus,
} from "@secho/contracts";
import {
  boolean,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { characters } from "./characters.ts";
import { conversations, messages } from "./conversations.ts";

export const proactivePreferences = pgTable(
  "proactive_preferences",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").default(true).notNull(),
    frequency: text("frequency", { enum: ["low", "normal", "high"] })
      .$type<ProactiveFrequency>()
      .default("normal")
      .notNull(),
    quietStart: text("quiet_start").default("23:00").notNull(),
    quietEnd: text("quiet_end").default("08:00").notNull(),
    timezone: text("timezone").default("UTC").notNull(),
    pausedUntil: timestamp("paused_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.characterId] })],
);

export const proactiveTriggers = pgTable(
  "proactive_triggers",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["greeting", "reconnect", "memory_followup"] })
      .$type<ProactiveTriggerKind>()
      .notNull(),
    reason: text("reason").notNull(),
    score: numeric("score", { precision: 4, scale: 3 }).notNull(),
    status: text("status", { enum: ["pending", "sent", "skipped", "failed"] })
      .$type<ProactiveTriggerStatus>()
      .default("pending")
      .notNull(),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_proactive_triggers_user_character_status_created_at").on(
      table.userId,
      table.characterId,
      table.status,
      table.createdAt,
    ),
  ],
);

export const proactiveFeedback = pgTable(
  "proactive_feedback",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    triggerId: uuid("trigger_id").references(() => proactiveTriggers.id, { onDelete: "set null" }),
    rating: text("rating", { enum: ["like", "dislike"] })
      .$type<ProactiveFeedbackRating>()
      .notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_proactive_feedback_message_id").on(table.messageId)],
);
