CREATE TABLE "memories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"conversation_id" uuid,
	"scope" text NOT NULL,
	"kind" text NOT NULL,
	"content" text NOT NULL,
	"importance" smallint NOT NULL,
	"confidence" real NOT NULL,
	"sensitivity" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"source_message_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extractor_version" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"embedding" vector(1536),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_accessed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "memory_cursor_message_id" uuid;--> statement-breakpoint
ALTER TABLE "prompt_snapshots" ADD COLUMN "memory_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_memories_user_character_status" ON "memories" USING btree ("user_id","character_id","status");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_memories_active_dedupe" ON "memories" ("user_id","character_id","dedupe_key") WHERE "status" = 'active';
CREATE INDEX IF NOT EXISTS "idx_memories_content_trgm" ON "memories" USING gin ("content" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_memories_embedding_hnsw" ON "memories" USING hnsw ("embedding" vector_cosine_ops) WHERE "embedding" IS NOT NULL;
