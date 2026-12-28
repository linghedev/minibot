CREATE TABLE "workflow_runs" (
	"chat_id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"definition" jsonb NOT NULL,
	"goal" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflows" (
	"id" text PRIMARY KEY NOT NULL,
	"definition" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_chat_id_channels_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;