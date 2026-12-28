CREATE TABLE "release_notes" (
	"id" text NOT NULL,
	"version" integer NOT NULL,
	"author" text NOT NULL,
	"title" text NOT NULL,
	"items" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "release_notes_id_version_pk" PRIMARY KEY("id","version")
);
