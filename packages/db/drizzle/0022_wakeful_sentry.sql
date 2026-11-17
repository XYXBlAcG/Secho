CREATE INDEX "idx_telegram_outbound_conversation" ON "telegram_outbound_messages" USING btree ("conversation_id");
--> statement-breakpoint
UPDATE outbox SET conversation_id = conversations.id FROM conversations WHERE outbox.payload->>'conversationId' = conversations.id::text;
--> statement-breakpoint
UPDATE telegram_outbound_messages SET status = 'failed', last_error = 'legacy_missing_conversation' WHERE status = 'pending' AND conversation_id IS NULL;
