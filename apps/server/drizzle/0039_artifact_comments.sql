CREATE TABLE "doc_comments" (
	"doc_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"anchor" jsonb NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"messages" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "doc_comments" ADD CONSTRAINT "doc_comments_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "doc_comments_document_idx" ON "doc_comments" USING btree ("doc_id","created_at");