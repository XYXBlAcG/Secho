import type { LlmProviderOption } from "@secho/contracts";
import { boolean, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.ts";

export const legacyLlmProviderSettings = pgTable("llm_provider_settings", {
  id: uuid("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider", { enum: ["fake", "openai-compatible", "ollama"] })
    .$type<LlmProviderOption>()
    .notNull(),
  baseUrl: text("base_url"),
  model: text("model").notNull(),
  apiKeyCiphertext: text("api_key_ciphertext"),
  apiKeyHint: text("api_key_hint"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const llmProviderConfigs = pgTable(
  "llm_provider_configs",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    provider: text("provider", { enum: ["fake", "openai-compatible", "opencode-go", "ollama"] })
      .$type<LlmProviderOption>()
      .notNull(),
    baseUrl: text("base_url"),
    model: text("model").notNull(),
    apiKeyCiphertext: text("api_key_ciphertext"),
    apiKeyHint: text("api_key_hint"),
    isActive: boolean("is_active").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uidx_llm_provider_configs_user_id_name").on(table.userId, table.name),
    index("idx_llm_provider_configs_user_id_is_active").on(table.userId, table.isActive),
  ],
);
