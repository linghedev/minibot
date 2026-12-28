CREATE TABLE "calendar_records" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"day" date NOT NULL,
	"owner" text NOT NULL,
	"kind" text NOT NULL,
	"note" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL
);
