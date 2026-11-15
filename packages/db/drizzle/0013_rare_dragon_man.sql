CREATE TABLE "conversation_turns" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"holder" text NOT NULL,
	"acquired_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telegram_links" ADD COLUMN "active_conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "conversation_turns" ADD CONSTRAINT "conversation_turns_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_links" ADD CONSTRAINT "telegram_links_active_conversation_id_conversations_id_fk" FOREIGN KEY ("active_conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;