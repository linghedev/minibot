CREATE TABLE "content_tags" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	CONSTRAINT "content_tags_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "tag_links" (
	"id" text PRIMARY KEY NOT NULL,
	"tag_id" text NOT NULL,
	"chat_id" text,
	"doc_id" text,
	"file_id" text,
	CONSTRAINT "tag_links_tag_id_chat_id_unique" UNIQUE("tag_id","chat_id"),
	CONSTRAINT "tag_links_tag_id_doc_id_unique" UNIQUE("tag_id","doc_id"),
	CONSTRAINT "tag_links_tag_id_file_id_unique" UNIQUE("tag_id","file_id"),
	CONSTRAINT "tag_links_one_target" CHECK (num_nonnulls("tag_links"."chat_id","tag_links"."doc_id","tag_links"."file_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "tag_links" ADD CONSTRAINT "tag_links_tag_id_content_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."content_tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_links" ADD CONSTRAINT "tag_links_chat_id_channels_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_links" ADD CONSTRAINT "tag_links_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tag_links" ADD CONSTRAINT "tag_links_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;