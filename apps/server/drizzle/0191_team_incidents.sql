CREATE TABLE "incidents" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"impact" text NOT NULL,
	"description" text NOT NULL,
	"owner_id" text NOT NULL,
	"owner" text NOT NULL,
	"timeline" jsonb DEFAULT '[]'::jsonb NOT NULL
);
