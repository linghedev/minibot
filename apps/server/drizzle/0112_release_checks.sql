CREATE TABLE "release_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"planned_date" date NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"items" jsonb NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
