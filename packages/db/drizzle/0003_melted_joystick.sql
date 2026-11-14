CREATE TABLE "lore_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"character_version_id" uuid NOT NULL,
	"keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"secondary_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"constant" boolean DEFAULT false NOT NULL,
	"selective" boolean DEFAULT false NOT NULL,
	"insertion_order" integer DEFAULT 0 NOT NULL,
	"position" text DEFAULT 'before_char' NOT NULL,
	"case_sensitive" boolean DEFAULT false NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lore_entries" ADD CONSTRAINT "lore_entries_character_version_id_character_versions_id_fk" FOREIGN KEY ("character_version_id") REFERENCES "public"."character_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_lore_entries_character_version_id" ON "lore_entries" USING btree ("character_version_id");