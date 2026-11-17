import type {
  MemoryExtractionRunStatus,
  MemoryKind,
  MemoryRealm,
  MemorySensitivity,
  MemoryScope,
  MemoryStatus,
} from "@secho/contracts";
import { sql } from "drizzle-orm";
import {
  index,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import type { MemoryDerivationKind, MemoryExtractionRunPayload } from "@secho/core";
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
    realm: text("realm", { enum: ["companion", "work", "shared"] })
      .$type<MemoryRealm>()
      .default("companion")
      .notNull(),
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
    uniqueIndex("uq_memories_active_dedupe")
      .on(table.userId, table.characterId, table.realm, table.dedupeKey)
      .where(sql`${table.status} = 'active'`),
  ],
);

export const memoryDerivations = pgTable(
  "memory_derivations",
  {
    derivedMemoryId: uuid("derived_memory_id")
      .notNull()
      .references(() => memories.id, { onDelete: "cascade" }),
    sourceMemoryId: uuid("source_memory_id")
      .notNull()
      .references(() => memories.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["conversation_summary", "reflection"] })
      .$type<MemoryDerivationKind>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.derivedMemoryId, table.sourceMemoryId] }),
    index("idx_memory_derivations_source").on(table.sourceMemoryId),
  ],
);

export const memoryExtractionRuns = pgTable(
  "memory_extraction_runs",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    windowStartMessageId: uuid("window_start_message_id").notNull(),
    windowEndMessageId: uuid("window_end_message_id").notNull(),
    payload: jsonb("payload").$type<MemoryExtractionRunPayload>().notNull(),
    status: text("status", { enum: ["pending", "applied", "failed"] })
      .$type<MemoryExtractionRunStatus>()
      .default("pending")
      .notNull(),
    attempts: smallint("attempts").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_memory_extraction_runs_conversation_status").on(
      table.conversationId,
      table.status,
      table.createdAt,
    ),
    uniqueIndex("uq_memory_extraction_runs_window").on(
      table.conversationId,
      table.windowEndMessageId,
    ),
  ],
);
