CREATE TABLE "sprint_retros" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"start_day" text NOT NULL,
	"end_day" text NOT NULL,
	"host_id" text NOT NULL,
	"host_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"entries" jsonb DEFAULT '[]'::jsonb NOT NULL
);
