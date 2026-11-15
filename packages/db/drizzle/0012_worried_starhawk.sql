CREATE TABLE "telegram_gateway_state" (
	"id" text PRIMARY KEY NOT NULL,
	"offset" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "telegram_outbound_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"chat_id" bigint NOT NULL,
	"text" text NOT NULL,
	"reply_to_message_id" bigint,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "telegram_update_receipts" (
	"update_id" bigint PRIMARY KEY NOT NULL,
	"chat_id" bigint NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "idx_telegram_outbound_status_next" ON "telegram_outbound_messages" USING btree ("status","next_attempt_at","created_at");--> statement-breakpoint
CREATE INDEX "idx_telegram_outbound_chat" ON "telegram_outbound_messages" USING btree ("chat_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_telegram_update_receipts_chat" ON "telegram_update_receipts" USING btree ("chat_id","received_at");