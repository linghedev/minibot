CREATE TABLE "inbox_mentions" (
	"member_id" text NOT NULL,
	"message_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	CONSTRAINT "inbox_mentions_member_id_message_id_pk" PRIMARY KEY("member_id","message_id"),
	CONSTRAINT "inbox_status" CHECK ("inbox_mentions"."status" in ('pending','later','done'))
);
--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD COLUMN "inbox_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_mentions" ADD CONSTRAINT "inbox_mentions_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_mentions" ADD CONSTRAINT "inbox_mentions_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_message_idx" ON "inbox_mentions" USING btree ("message_id");--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "draft_inbox_status" CHECK ("skill_drafts"."inbox_status" in ('pending','later','done'));