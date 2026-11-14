ALTER TABLE "character_versions" ADD COLUMN "attribute_weights" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "prompt_snapshots" ADD COLUMN "attribute_plan" jsonb;