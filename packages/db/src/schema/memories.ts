import type { MemoryKind, MemorySensitivity, MemoryScope, MemoryStatus } from "@secho/contracts";
import {
  index,
  jsonb,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { characters } from "./characters.ts";
import { conversations } from "./conversations.ts";

export const memories = pgTable(
  "memories",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    scope: text("scope", { enum: ["user_global", "character_user", "conversation"] })
      .$type<MemoryScope>()
      .notNull(),
    kind: text("kind", {
      enum: [
        "fact",
        "preference",
        "boundary",
        "episode",
        "summary",
        "promise",
        "relationship_event",
      ],
    })
      .$type<MemoryKind>()
      .notNull(),
    content: text("content").notNull(),
    importance: smallint("importance").notNull(),
    confidence: real("confidence").notNull(),
    sensitivity: text("sensitivity", { enum: ["normal", "sensitive", "secret"] })
      .$type<MemorySensitivity>()
      .notNull(),
    status: text("status", { enum: ["active", "deleted", "superseded"] })
      .$type<MemoryStatus>()
      .default("active")
      .notNull(),
    sourceMessageIds: jsonb("source_message_ids").$type<string[]>().default([]).notNull(),
    extractorVersion: text("extractor_version").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_memories_user_character_status").on(table.userId, table.characterId, table.status),
  ],
);
