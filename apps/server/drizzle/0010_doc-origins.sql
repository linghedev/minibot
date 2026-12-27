CREATE TABLE "doc_origins" (
	"doc_id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"snapshot" json NOT NULL
);
--> statement-breakpoint
ALTER TABLE "doc_origins" ADD CONSTRAINT "doc_origins_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;