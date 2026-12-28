CREATE TABLE "request_pool" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"source" text NOT NULL,
	"proposer" text NOT NULL,
	"message_id" text,
	"priority" text NOT NULL,
	"status" text DEFAULT '待评估' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"follow_up" text DEFAULT '' NOT NULL,
	CONSTRAINT "request_status_check" CHECK ("request_pool"."status" in ('待评估','已采纳','进行中','已完成','不做')),
	CONSTRAINT "request_priority_check" CHECK ("request_pool"."priority" in ('高','中','低'))
);
--> statement-breakpoint
ALTER TABLE "request_pool" ADD CONSTRAINT "request_pool_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;