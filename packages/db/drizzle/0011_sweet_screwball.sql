CREATE TABLE "memory_derivations" (
	"derived_memory_id" uuid NOT NULL,
	"source_memory_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_derivations_derived_memory_id_source_memory_id_pk" PRIMARY KEY("derived_memory_id","source_memory_id")
);
--> statement-breakpoint
ALTER TABLE "profile_reviews" ADD COLUMN "sensitivity" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "profile_reviews" ADD COLUMN "invalidated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "memory_derivations" ADD CONSTRAINT "memory_derivations_derived_memory_id_memories_id_fk" FOREIGN KEY ("derived_memory_id") REFERENCES "public"."memories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_derivations" ADD CONSTRAINT "memory_derivations_source_memory_id_memories_id_fk" FOREIGN KEY ("source_memory_id") REFERENCES "public"."memories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_memory_derivations_source" ON "memory_derivations" USING btree ("source_memory_id");