CREATE TABLE "blockers" (
	"id" text PRIMARY KEY NOT NULL,
	"problem" text NOT NULL,
	"impact" text NOT NULL,
	"owner_id" text,
	"message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"result" text
);
--> statement-breakpoint
ALTER TABLE "blockers" ADD CONSTRAINT "blockers_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blockers" ADD CONSTRAINT "blockers_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;