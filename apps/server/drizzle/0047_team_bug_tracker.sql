CREATE TABLE "bugs" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"steps" text NOT NULL,
	"severity" text NOT NULL,
	"status" text DEFAULT '待处理' NOT NULL,
	"owner_id" text,
	"message_id" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bug_status_check" CHECK ("bugs"."status" in ('待处理','修复中','已修复','已关闭')),
	CONSTRAINT "bug_severity_check" CHECK ("bugs"."severity" in ('严重','高','中','低'))
);
--> statement-breakpoint
ALTER TABLE "bugs" ADD CONSTRAINT "bugs_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bugs" ADD CONSTRAINT "bugs_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;