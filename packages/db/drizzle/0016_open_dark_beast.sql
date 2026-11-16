CREATE TABLE "proactive_feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"trigger_id" uuid,
	"rating" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proactive_preferences" (
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"frequency" text DEFAULT 'normal' NOT NULL,
	"quiet_start" text DEFAULT '23:00' NOT NULL,
	"quiet_end" text DEFAULT '08:00' NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"paused_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proactive_preferences_user_id_character_id_pk" PRIMARY KEY("user_id","character_id")
);
--> statement-breakpoint
CREATE TABLE "proactive_triggers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"character_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"score" numeric(4, 3) NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "proactive_trigger_id" uuid;--> statement-breakpoint
ALTER TABLE "proactive_feedback" ADD CONSTRAINT "proactive_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_feedback" ADD CONSTRAINT "proactive_feedback_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_feedback" ADD CONSTRAINT "proactive_feedback_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_feedback" ADD CONSTRAINT "proactive_feedback_trigger_id_proactive_triggers_id_fk" FOREIGN KEY ("trigger_id") REFERENCES "public"."proactive_triggers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_preferences" ADD CONSTRAINT "proactive_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_preferences" ADD CONSTRAINT "proactive_preferences_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_triggers" ADD CONSTRAINT "proactive_triggers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_triggers" ADD CONSTRAINT "proactive_triggers_character_id_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_triggers" ADD CONSTRAINT "proactive_triggers_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proactive_triggers" ADD CONSTRAINT "proactive_triggers_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_proactive_feedback_message_id" ON "proactive_feedback" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "idx_proactive_triggers_user_character_status_created_at" ON "proactive_triggers" USING btree ("user_id","character_id","status","created_at");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_proactive_trigger_id_proactive_triggers_id_fk" FOREIGN KEY ("proactive_trigger_id") REFERENCES "public"."proactive_triggers"("id") ON DELETE set null ON UPDATE no action;