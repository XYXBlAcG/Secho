import type { MemorySensitivity, ProfileReviewStatus } from "@secho/contracts";
import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { characters } from "./characters.ts";

export const profileReviews = pgTable(
  "profile_reviews",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    memoryIds: jsonb("memory_ids").$type<string[]>().default([]).notNull(),
    sensitivity: text("sensitivity", { enum: ["normal", "sensitive", "secret"] })
      .$type<MemorySensitivity>()
      .default("normal")
      .notNull(),
    status: text("status", { enum: ["pending", "accepted", "dismissed"] })
      .$type<ProfileReviewStatus>()
      .default("pending")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_profile_reviews_user_character_status").on(
      table.userId,
      table.characterId,
      table.status,
    ),
  ],
);
