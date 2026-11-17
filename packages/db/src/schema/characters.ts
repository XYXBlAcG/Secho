import type { AttributeWeights, CharacterCore, CharacterProfile } from "@secho/contracts";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.ts";

export const characters = pgTable(
  "characters",
  {
    id: uuid("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nickname: text("nickname"),
    visibility: text("visibility", { enum: ["private", "public"] })
      .default("private")
      .notNull(),
    personaFrozen: boolean("persona_frozen").default(false).notNull(),
    currentVersionId: uuid("current_version_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_characters_owner_id").on(table.ownerId)],
);

export const characterVersions = pgTable(
  "character_versions",
  {
    id: uuid("id").primaryKey(),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    core: jsonb("core").$type<CharacterCore>().notNull(),
    profile: jsonb("profile").$type<CharacterProfile | null>(),
    attributeWeights: jsonb("attribute_weights").$type<AttributeWeights>().default({}).notNull(),
    sourceCard: jsonb("source_card").$type<Record<string, unknown>>().default({}).notNull(),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_character_versions_character_id_version").on(table.characterId, table.version),
  ],
);
