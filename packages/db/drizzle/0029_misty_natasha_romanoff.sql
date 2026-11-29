CREATE TABLE "character_reference_images" (
	"id" uuid PRIMARY KEY NOT NULL,
	"character_id" uuid NOT NULL,
	"media_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"sha256" text NOT NULL,
	"data" "bytea" NOT NULL,
	"position" smallint NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "character_visual_profiles" (
	"character_id" uuid PRIMARY KEY NOT NULL,
	"appearance_prompt" text DEFAULT '' NOT NULL,
	"style" text DEFAULT '' NOT NULL,
	"negative_prompt" text DEFAULT '' NOT NULL,
	"seed_lock" integer,
	"provider_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"media_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"sha256" text NOT NULL,
	"data" "bytea" NOT NULL,
	"provider_config_id" uuid,
	"prompt" text NOT NULL,
	"negative_prompt" text NOT NULL,
	"seed" bigint,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_provider_configs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"base_url" text NOT NULL,
	"api_key_ciphertext" text,
	"api_key_hint" text,
	"workflow" jsonb NOT NULL,
	"mapping" jsonb NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "character_reference_images" ADD CONSTRAINT "character_reference_images_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_visual_profiles" ADD CONSTRAINT "character_visual_profiles_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_visual_profiles" ADD CONSTRAINT "character_visual_profiles_provider_id_media_provider_configs_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."media_provider_configs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_provider_config_id_media_provider_configs_id_fk" FOREIGN KEY ("provider_config_id") REFERENCES "public"."media_provider_configs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_provider_configs" ADD CONSTRAINT "media_provider_configs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uidx_character_reference_images_character_id_sha256" ON "character_reference_images" USING btree ("character_id","sha256");--> statement-breakpoint
CREATE INDEX "idx_character_reference_images_character_id" ON "character_reference_images" USING btree ("character_id");--> statement-breakpoint
CREATE INDEX "idx_media_assets_owner_id_character_id_created_at" ON "media_assets" USING btree ("owner_id","character_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uidx_media_provider_configs_user_id_name" ON "media_provider_configs" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "idx_media_provider_configs_user_id_is_active" ON "media_provider_configs" USING btree ("user_id","is_active");