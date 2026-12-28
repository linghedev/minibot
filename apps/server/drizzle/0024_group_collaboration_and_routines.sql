CREATE TABLE "chat_users" (
	"channel_id" text NOT NULL,
	"user_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "chat_users_channel_id_user_id_pk" PRIMARY KEY("channel_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "pending_group_messages" (
	"message_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handoffs" (
	"channel_id" text NOT NULL,
	"parent_id" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"trigger_id" text,
	"sender_id" text NOT NULL,
	"sender_name" text NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"task" text NOT NULL,
	"request_id" text,
	"run_id" text NOT NULL,
	"message_id" text NOT NULL,
	"report_back" boolean NOT NULL,
	"report_run_id" text,
	"report_error" text,
	CONSTRAINT "handoffs_parent_id_tool_call_id_pk" PRIMARY KEY("parent_id","tool_call_id"),
	CONSTRAINT "handoffs_run_id_unique" UNIQUE("run_id"),
	CONSTRAINT "handoffs_public_check" CHECK (not "handoffs"."report_back" or "handoffs"."request_id" is not null),
	CONSTRAINT "handoffs_report_check" CHECK ("handoffs"."report_run_id" is null or "handoffs"."report_error" is null)
);
--> statement-breakpoint
CREATE TABLE "routine_occurrences" (
	"id" text PRIMARY KEY NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "routine_occurrences_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"bot_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"routine_id" text NOT NULL,
	"revision" integer NOT NULL,
	"name" text NOT NULL,
	"instruction" text NOT NULL,
	"timezone" text NOT NULL,
	"via" text NOT NULL,
	"scheduled_at" timestamp with time zone,
	"missed_through" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"fire_id" text,
	"status" text NOT NULL,
	"reason" text,
	"watch_failure" boolean DEFAULT false NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "routine_occurrences_fire_id_unique" UNIQUE("fire_id"),
	CONSTRAINT "routine_occurrences_status_check" CHECK ("routine_occurrences"."status" in ('missed','running','succeeded','partial','failed','cancelled','interrupted')),
	CONSTRAINT "routine_occurrences_via_check" CHECK ("routine_occurrences"."via" in ('schedule','manual','webhook','makeup'))
);
--> statement-breakpoint
CREATE TABLE "source_watch_states" (
	"routine_id" text PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"ticket" text NOT NULL,
	"failed" boolean DEFAULT false NOT NULL,
	"baseline_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"snapshot" jsonb
);
--> statement-breakpoint
CREATE TABLE "bot_usage_reminders" (
	"bot_id" text PRIMARY KEY NOT NULL,
	"monthly_tokens" bigint NOT NULL,
	CONSTRAINT "bot_usage_reminders_positive" CHECK ("bot_usage_reminders"."monthly_tokens" > 0)
);
--> statement-breakpoint
CREATE TABLE "selection_usage" (
	"message_id" text PRIMARY KEY NOT NULL,
	"model_ref" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer NOT NULL,
	"cache_write_tokens" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "selection_usage_tokens_check" CHECK ("selection_usage"."input_tokens" >= 0 and "selection_usage"."output_tokens" >= 0 and "selection_usage"."cache_read_tokens" >= 0 and "selection_usage"."cache_write_tokens" >= 0)
);
--> statement-breakpoint
CREATE TABLE "im_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"message_id" text NOT NULL,
	"call_id" text NOT NULL,
	"event_id" text NOT NULL,
	"approval_revision" integer NOT NULL,
	"account" text NOT NULL,
	"name" text NOT NULL,
	"text" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "im_drafts_run_id_call_id_unique" UNIQUE("run_id","call_id"),
	CONSTRAINT "im_drafts_state" CHECK ("im_drafts"."state" in ('pending', 'cancelled', 'confirmed'))
);
--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "restrict_users" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "auto_reply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "mentions" jsonb;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "watch" jsonb;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "next_revision" integer;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "next_timezone" text;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD COLUMN "draft_id" text;--> statement-breakpoint
ALTER TABLE "im_places" ADD COLUMN "approval_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_users" ADD CONSTRAINT "chat_users_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_users" ADD CONSTRAINT "chat_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_group_messages" ADD CONSTRAINT "pending_group_messages_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routine_occurrences" ADD CONSTRAINT "routine_occurrences_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routine_occurrences" ADD CONSTRAINT "routine_occurrences_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_watch_states" ADD CONSTRAINT "source_watch_states_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_usage_reminders" ADD CONSTRAINT "bot_usage_reminders_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_event_id_im_inbound_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."im_inbound"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_users_user_idx" ON "chat_users" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "handoffs_parent_bot_idx" ON "handoffs" USING btree ("parent_id","bot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "handoffs_trigger_bot_idx" ON "handoffs" USING btree ("trigger_id","bot_id");--> statement-breakpoint
CREATE INDEX "handoffs_pending_idx" ON "handoffs" USING btree ("channel_id","parent_id") WHERE "handoffs"."report_back" and "handoffs"."report_run_id" is null and "handoffs"."report_error" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "routine_occurrences_schedule_idx" ON "routine_occurrences" USING btree ("routine_id","revision","scheduled_at");--> statement-breakpoint
CREATE INDEX "routine_occurrences_bot_idx" ON "routine_occurrences" USING btree ("bot_id","position");--> statement-breakpoint
CREATE INDEX "routine_occurrences_routine_idx" ON "routine_occurrences" USING btree ("routine_id","position");--> statement-breakpoint
CREATE INDEX "selection_usage_time_idx" ON "selection_usage" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "im_drafts_state_created_at_index" ON "im_drafts" USING btree ("state","created_at");--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_draft_id_im_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."im_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_draft_id_unique" UNIQUE("draft_id");--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_auto_reply_check" CHECK (not "channels"."auto_reply" or ("channels"."bot_id" is null and "channels"."lead_bot_id" is null));--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_watch_check" CHECK ("routines"."watch" is null or ("routines"."cron" is not null and "routines"."webhook_token" is null));