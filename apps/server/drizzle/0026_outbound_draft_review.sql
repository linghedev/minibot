CREATE TABLE "draft_policies" (
	"bot_id" text PRIMARY KEY NOT NULL,
	"policy" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbound_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"logical_key" text NOT NULL,
	"run_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"chat_id" text NOT NULL,
	"chat_name" text,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"text" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"history" jsonb NOT NULL,
	"rewrite" text,
	"place_id" text,
	"deliveries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"document" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbound_drafts_logical_key_unique" UNIQUE("logical_key"),
	CONSTRAINT "outbound_drafts_rewrite_unique" UNIQUE("rewrite")
);
--> statement-breakpoint
ALTER TABLE "draft_policies" ADD CONSTRAINT "draft_policies_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;