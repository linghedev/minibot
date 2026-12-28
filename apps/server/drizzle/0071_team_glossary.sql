CREATE TABLE "team_glossary" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"definition" text NOT NULL,
	"category" text NOT NULL,
	"aliases" text[] NOT NULL,
	"avoided" text[] NOT NULL,
	CONSTRAINT "team_glossary_name_key_unique" UNIQUE("name_key")
);
