import type { RelationshipIntent, RelationshipStage } from "@secho/contracts";
import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { characters } from "./characters.ts";

export const relationshipStates = pgTable(
  "relationship_states",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    familiarity: smallint("familiarity").default(0).notNull(),
    trust: smallint("trust").default(0).notNull(),
    affection: smallint("affection").default(0).notNull(),
    tension: smallint("tension").default(0).notNull(),
    stage: text("stage", {
      enum: ["stranger", "acquaintance", "familiar", "close", "bonded"],
    })
      .$type<RelationshipStage>()
      .default("stranger")
      .notNull(),
    intent: text("intent", {
      enum: ["friend", "romantic", "mentor", "colleague", "rival"],
    })
      .$type<RelationshipIntent>()
      .default("friend")
      .notNull(),
    interactionCount: integer("interaction_count").default(0).notNull(),
    lastInteractionAt: timestamp("last_interaction_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.characterId] })],
);

export const traitEvidence = pgTable(
  "trait_evidence",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    attributeId: text("attribute_id").notNull(),
    direction: smallint("direction").notNull(),
    strength: smallint("strength").notNull(),
    confidence: real("confidence").notNull(),
    kind: text("kind", {
      enum: ["explicit_preference", "correction", "praise", "inference", "negative_feedback"],
    }).notNull(),
    sourceMessageIds: jsonb("source_message_ids").$type<string[]>().default([]).notNull(),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_trait_evidence_user_character_created_at").on(
      table.userId,
      table.characterId,
      table.createdAt,
    ),
  ],
);

export const traitUpdates = pgTable(
  "trait_updates",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    attributeId: text("attribute_id").notNull(),
    beforeWeight: smallint("before_weight").notNull(),
    afterWeight: smallint("after_weight").notNull(),
    reason: text("reason").notNull(),
    evidenceIds: jsonb("evidence_ids").$type<string[]>().default([]).notNull(),
    approvedBy: text("approved_by", { enum: ["auto", "user"] })
      .default("auto")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_trait_updates_user_character_created_at").on(
      table.userId,
      table.characterId,
      table.createdAt,
    ),
  ],
);
