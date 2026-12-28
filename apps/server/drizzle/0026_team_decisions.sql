CREATE TABLE "team_decisions" (
	"id" text PRIMARY KEY NOT NULL,
	"project" text NOT NULL,
	"conclusion" text NOT NULL,
	"reason" text NOT NULL,
	"maker" text NOT NULL,
	"links" text[] NOT NULL,
	"message_id" text,
	"confirmed_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replaced_by" text,
	"replaced_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "team_decisions" ADD CONSTRAINT "team_decisions_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_decisions" ADD CONSTRAINT "team_decisions_replaced_by_team_decisions_id_fk" FOREIGN KEY ("replaced_by") REFERENCES "public"."team_decisions"("id") ON DELETE no action ON UPDATE no action;