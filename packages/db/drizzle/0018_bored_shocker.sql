CREATE TABLE "chat_turns" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"leaf_message_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"telegram_chat_id" text,
	"first_received_at" timestamp with time zone NOT NULL,
	"last_received_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"lease_until" timestamp with time zone,
	"status" text NOT NULL,
	"interruptions" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "input_key" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "role_state" jsonb;--> statement-breakpoint
ALTER TABLE "telegram_outbound_messages" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_turns" ADD CONSTRAINT "chat_turns_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_turns" ADD CONSTRAINT "chat_turns_leaf_message_id_messages_id_fk" FOREIGN KEY ("leaf_message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_chat_turns_due" ON "chat_turns" USING btree ("status","due_at");--> statement-breakpoint
ALTER TABLE "telegram_outbound_messages" ADD CONSTRAINT "telegram_outbound_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_input_key_unique" UNIQUE("input_key");