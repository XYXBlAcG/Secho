DROP INDEX "idx_telegram_outbound_chat";--> statement-breakpoint
ALTER TABLE "telegram_outbound_messages" ADD COLUMN "queue_sequence" bigserial NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_telegram_outbound_chat" ON "telegram_outbound_messages" USING btree ("chat_id","queue_sequence");