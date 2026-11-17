import type {
  EvalBlindOrder,
  EvalPreference,
  EvalRatingTag,
  EvalSampleSlot,
  EvalScore,
} from "@secho/contracts";
import { sql } from "drizzle-orm";
import {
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

export const evalRuns = pgTable(
  "eval_runs",
  {
    id: uuid("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    source: text("source", { enum: ["imported", "generated"] }).notNull(),
    status: text("status", { enum: ["active", "closed"] })
      .default("active")
      .notNull(),
    sourceHash: text("source_hash"),
    dataset: jsonb("dataset").$type<Record<string, unknown>>().default({}).notNull(),
    model: text("model"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_eval_runs_owner_created").on(table.ownerId, table.createdAt),
    uniqueIndex("uq_eval_runs_owner_source_hash").on(table.ownerId, table.sourceHash),
  ],
);

export const evalCases = pgTable(
  "eval_cases",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => evalRuns.id, { onDelete: "cascade" }),
    caseKey: text("case_key").notNull(),
    characterName: text("character_name").notNull(),
    counterpartName: text("counterpart_name"),
    mode: text("mode", { enum: ["companion", "work"] }),
    relationship: text("relationship"),
    prehistory: jsonb("prehistory")
      .$type<Array<{ speaker: "user" | "character"; text: string }>>()
      .default([])
      .notNull(),
    userMessages: jsonb("user_messages").$type<string[]>().default([]).notNull(),
    acceptableStrategies: jsonb("acceptable_strategies").$type<string[]>().default([]).notNull(),
    factConstraints: jsonb("fact_constraints").$type<string[]>().default([]).notNull(),
    scoringAnchor: text("scoring_anchor"),
    blindOrder: text("blind_order", { enum: ["AB", "BA"] })
      .$type<EvalBlindOrder>()
      .default("AB")
      .notNull(),
    orderIndex: integer("order_index").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_eval_cases_run_key").on(table.runId, table.caseKey),
    index("idx_eval_cases_run_order").on(table.runId, table.orderIndex),
  ],
);

export const evalSamples = pgTable(
  "eval_samples",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => evalRuns.id, { onDelete: "cascade" }),
    caseId: uuid("case_id")
      .notNull()
      .references(() => evalCases.id, { onDelete: "cascade" }),
    slot: text("slot", { enum: ["A", "B"] })
      .$type<EvalSampleSlot>()
      .notNull(),
    variantLabel: text("variant_label").notNull(),
    variantConfig: jsonb("variant_config").$type<Record<string, unknown>>().default({}).notNull(),
    deliveredText: text("delivered_text").notNull(),
    rawText: text("raw_text").default("").notNull(),
    internalPolicy: jsonb("internal_policy"),
    meta: jsonb("meta").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("uq_eval_samples_case_slot").on(table.caseId, table.slot)],
);

export const evalRatings = pgTable(
  "eval_ratings",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => evalRuns.id, { onDelete: "cascade" }),
    caseId: uuid("case_id")
      .notNull()
      .references(() => evalCases.id, { onDelete: "cascade" }),
    reviewerId: text("reviewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    preference: text("preference", {
      enum: ["left", "right", "both", "neither", "skip"],
    })
      .$type<EvalPreference>()
      .notNull(),
    scores: jsonb("scores").$type<EvalScore>(),
    tags: jsonb("tags").$type<EvalRatingTag[]>().default([]).notNull(),
    annotations: jsonb("annotations")
      .$type<Array<{ sampleId: string | null; quote: string }>>()
      .default([])
      .notNull(),
    rewrite: text("rewrite"),
    status: text("status", { enum: ["active", "revoked"] })
      .default("active")
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("uq_eval_ratings_active_case_reviewer")
      .on(table.caseId, table.reviewerId)
      .where(sql`${table.status} = 'active'`),
    index("idx_eval_ratings_run_reviewer").on(table.runId, table.reviewerId),
  ],
);
