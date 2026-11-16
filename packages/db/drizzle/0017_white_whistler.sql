CREATE TABLE "llm_provider_configs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"base_url" text,
	"model" text NOT NULL,
	"api_key_ciphertext" text,
	"api_key_hint" text,
	"is_active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "llm_provider_configs" ADD CONSTRAINT "llm_provider_configs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uidx_llm_provider_configs_user_id_name" ON "llm_provider_configs" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "idx_llm_provider_configs_user_id_is_active" ON "llm_provider_configs" USING btree ("user_id","is_active");--> statement-breakpoint
INSERT INTO "llm_provider_configs" ("id", "user_id", "name", "provider", "base_url", "model", "api_key_ciphertext", "api_key_hint", "is_active", "created_at", "updated_at")
SELECT "id", "user_id", '默认配置', "provider", "base_url", "model", "api_key_ciphertext", "api_key_hint", true, "created_at", "updated_at"
FROM "llm_provider_settings";
