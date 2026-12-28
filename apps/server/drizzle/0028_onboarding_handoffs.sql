CREATE TABLE "handoffs" (
	"id" text NOT NULL,
	"version" integer NOT NULL,
	"publisher" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"content" jsonb NOT NULL,
	CONSTRAINT "handoffs_id_version_pk" PRIMARY KEY("id","version")
);
