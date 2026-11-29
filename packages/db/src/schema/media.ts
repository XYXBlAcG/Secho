import type { ComfyMapping, ImageMediaType, MediaProviderKind } from "@secho/contracts";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.ts";
import { bytea } from "./bytes.ts";
import { characters } from "./characters.ts";
import { messages } from "./conversations.ts";

export const mediaProviderConfigs = pgTable(
  "media_provider_configs",
  {
    id: uuid("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["comfyui"] })
      .$type<MediaProviderKind>()
      .notNull(),
    baseUrl: text("base_url").notNull(),
    apiKeyCiphertext: text("api_key_ciphertext"),
    apiKeyHint: text("api_key_hint"),
    workflow: jsonb("workflow").$type<Record<string, unknown>>().notNull(),
    mapping: jsonb("mapping").$type<ComfyMapping>().notNull(),
    isActive: boolean("is_active").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uidx_media_provider_configs_user_id_name").on(table.userId, table.name),
    index("idx_media_provider_configs_user_id_is_active").on(table.userId, table.isActive),
  ],
);

export const characterVisualProfiles = pgTable("character_visual_profiles", {
  characterId: uuid("character_id")
    .primaryKey()
    .references(() => characters.id, { onDelete: "cascade" }),
  appearancePrompt: text("appearance_prompt").default("").notNull(),
  style: text("style").default("").notNull(),
  negativePrompt: text("negative_prompt").default("").notNull(),
  seedLock: integer("seed_lock"),
  providerId: uuid("provider_id").references(() => mediaProviderConfigs.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const characterReferenceImages = pgTable(
  "character_reference_images",
  {
    id: uuid("id").primaryKey(),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    mediaType: text("media_type", { enum: ["image/jpeg", "image/png", "image/webp"] })
      .$type<ImageMediaType>()
      .notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: text("sha256").notNull(),
    data: bytea("data").notNull(),
    position: smallint("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("uidx_character_reference_images_character_id_sha256").on(
      table.characterId,
      table.sha256,
    ),
    index("idx_character_reference_images_character_id").on(table.characterId),
  ],
);

export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    characterId: uuid("character_id")
      .notNull()
      .references(() => characters.id, { onDelete: "cascade" }),
    mediaType: text("media_type", { enum: ["image/jpeg", "image/png", "image/webp"] })
      .$type<ImageMediaType>()
      .notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: text("sha256").notNull(),
    data: bytea("data").notNull(),
    providerConfigId: uuid("provider_config_id").references(() => mediaProviderConfigs.id, {
      onDelete: "set null",
    }),
    prompt: text("prompt").notNull(),
    negativePrompt: text("negative_prompt").notNull(),
    seed: bigint("seed", { mode: "number" }),
    params: jsonb("params").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("idx_media_assets_owner_id_character_id_created_at").on(
      table.ownerId,
      table.characterId,
      table.createdAt,
    ),
  ],
);

export const messageMedia = pgTable(
  "message_media",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.assetId] })],
);
