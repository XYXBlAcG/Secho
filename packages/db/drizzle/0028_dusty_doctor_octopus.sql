CREATE TABLE "eval_cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"case_key" text NOT NULL,
	"character_name" text NOT NULL,
	"counterpart_name" text,
	"mode" text,
	"relationship" text,
	"prehistory" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"user_messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"acceptable_strategies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fact_constraints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"scoring_anchor" text,
	"blind_order" text DEFAULT 'AB' NOT NULL,
	"order_index" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eval_ratings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"reviewer_id" text NOT NULL,
	"preference" text NOT NULL,
	"scores" jsonb,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"annotations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rewrite" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "eval_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"title" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"source_hash" text,
	"dataset" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eval_samples" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"variant_label" text NOT NULL,
	"variant_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"delivered_text" text NOT NULL,
	"raw_text" text DEFAULT '' NOT NULL,
	"internal_policy" jsonb,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "eval_cases" ADD CONSTRAINT "eval_cases_run_id_eval_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_ratings" ADD CONSTRAINT "eval_ratings_run_id_eval_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_ratings" ADD CONSTRAINT "eval_ratings_case_id_eval_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."eval_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_ratings" ADD CONSTRAINT "eval_ratings_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_samples" ADD CONSTRAINT "eval_samples_run_id_eval_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_samples" ADD CONSTRAINT "eval_samples_case_id_eval_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."eval_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_eval_cases_run_key" ON "eval_cases" USING btree ("run_id","case_key");--> statement-breakpoint
CREATE INDEX "idx_eval_cases_run_order" ON "eval_cases" USING btree ("run_id","order_index");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_eval_ratings_active_case_reviewer" ON "eval_ratings" USING btree ("case_id","reviewer_id") WHERE "eval_ratings"."status" = 'active';--> statement-breakpoint
CREATE INDEX "idx_eval_ratings_run_reviewer" ON "eval_ratings" USING btree ("run_id","reviewer_id");--> statement-breakpoint
CREATE INDEX "idx_eval_runs_owner_created" ON "eval_runs" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_eval_runs_owner_source_hash" ON "eval_runs" USING btree ("owner_id","source_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_eval_samples_case_slot" ON "eval_samples" USING btree ("case_id","slot");