CREATE TABLE "memory_extraction_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"window_start_message_id" uuid NOT NULL,
	"window_end_message_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "memory_extraction_runs" ADD CONSTRAINT "memory_extraction_runs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_extraction_runs" ADD CONSTRAINT "memory_extraction_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_extraction_runs" ADD CONSTRAINT "memory_extraction_runs_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_memory_extraction_runs_conversation_status" ON "memory_extraction_runs" USING btree ("conversation_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_memory_extraction_runs_window" ON "memory_extraction_runs" USING btree ("conversation_id","window_end_message_id");