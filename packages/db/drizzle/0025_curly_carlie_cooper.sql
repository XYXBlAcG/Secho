ALTER TABLE "characters" ADD COLUMN "persona_frozen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "memories" ADD COLUMN "realm" text DEFAULT 'companion' NOT NULL;--> statement-breakpoint
DROP INDEX IF EXISTS "uq_memories_active_dedupe";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_memories_active_dedupe" ON "memories" USING btree ("user_id","character_id","realm","dedupe_key") WHERE "memories"."status" = 'active';