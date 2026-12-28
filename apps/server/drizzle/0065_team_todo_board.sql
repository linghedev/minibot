CREATE TABLE "todos" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"project" text NOT NULL,
	"status" text NOT NULL,
	"due" date,
	"member_id" text,
	"bot_id" text,
	"source_id" text,
	"result_bot_id" text,
	"message_id" text,
	CONSTRAINT "todos_owner" CHECK ("todos"."member_id" is null or "todos"."bot_id" is null),
	CONSTRAINT "todos_status" CHECK ("todos"."status" in ('open','doing','done'))
);
--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "todos_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "todos_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "todos_source_id_channels_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "todos_result_bot_id_bots_id_fk" FOREIGN KEY ("result_bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "todos_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;