ALTER TABLE "telegram_outbound_messages" ADD COLUMN "kind" text DEFAULT 'text' NOT NULL;--> statement-breakpoint
ALTER TABLE "telegram_outbound_messages" ADD COLUMN "sticker_file_id" text;