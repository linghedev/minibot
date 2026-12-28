CREATE TABLE "weekly_reports" (
	"id" text PRIMARY KEY NOT NULL,
	"start" date NOT NULL,
	"author" text NOT NULL,
	"items" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
