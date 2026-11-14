CREATE TABLE "relationship_states" (
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"familiarity" smallint DEFAULT 0 NOT NULL,
	"trust" smallint DEFAULT 0 NOT NULL,
	"affection" smallint DEFAULT 0 NOT NULL,
	"tension" smallint DEFAULT 0 NOT NULL,
	"stage" text DEFAULT 'stranger' NOT NULL,
	"intent" text DEFAULT 'friend' NOT NULL,
	"interaction_count" integer DEFAULT 0 NOT NULL,
	"last_interaction_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relationship_states_user_id_character_id_pk" PRIMARY KEY("user_id","character_id")
);
--> statement-breakpoint
CREATE TABLE "trait_evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"attribute_id" text NOT NULL,
	"direction" smallint NOT NULL,
	"strength" smallint NOT NULL,
	"confidence" real NOT NULL,
	"kind" text NOT NULL,
	"source_message_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trait_updates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"attribute_id" text NOT NULL,
	"before_weight" smallint NOT NULL,
	"after_weight" smallint NOT NULL,
	"reason" text NOT NULL,
	"evidence_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved_by" text DEFAULT 'auto' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "relationship_states" ADD CONSTRAINT "relationship_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_states" ADD CONSTRAINT "relationship_states_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trait_evidence" ADD CONSTRAINT "trait_evidence_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trait_evidence" ADD CONSTRAINT "trait_evidence_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trait_updates" ADD CONSTRAINT "trait_updates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trait_updates" ADD CONSTRAINT "trait_updates_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_trait_evidence_user_character_created_at" ON "trait_evidence" USING btree ("user_id","character_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_trait_updates_user_character_created_at" ON "trait_updates" USING btree ("user_id","character_id","created_at");