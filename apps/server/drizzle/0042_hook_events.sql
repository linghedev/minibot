CREATE TABLE "hook_events" (
	"id" text PRIMARY KEY NOT NULL,
	"routine_id" text NOT NULL,
	"request" jsonb NOT NULL,
	"status" text NOT NULL,
	"replay_of" text,
	"reply" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "hook_filter" jsonb;--> statement-breakpoint
ALTER TABLE "hook_events" ADD CONSTRAINT "hook_events_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hook_events_recent" ON "hook_events" USING btree ("routine_id","created_at");