CREATE TABLE "chat_todos" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"message_id" text,
	"owner_id" text,
	"due" date,
	"status" text DEFAULT 'pending' NOT NULL,
	"link" text,
	"bot_id" text,
	"run_id" text,
	"reply_id" text,
	"result" text,
	CONSTRAINT "chat_todos_run_id_unique" UNIQUE("run_id"),
	CONSTRAINT "chat_todos_status_check" CHECK ("chat_todos"."status" in ('pending','doing','done'))
);
--> statement-breakpoint
ALTER TABLE "chat_todos" ADD CONSTRAINT "chat_todos_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_todos" ADD CONSTRAINT "chat_todos_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_todos" ADD CONSTRAINT "chat_todos_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_todos" ADD CONSTRAINT "chat_todos_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_todos" ADD CONSTRAINT "chat_todos_reply_id_messages_id_fk" FOREIGN KEY ("reply_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;