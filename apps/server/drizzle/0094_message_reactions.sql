CREATE TABLE "message_reactions" (
	"message_id" text NOT NULL,
	"member_id" text NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "message_reactions_message_id_member_id_kind_pk" PRIMARY KEY("message_id","member_id","kind")
);
--> statement-breakpoint
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;