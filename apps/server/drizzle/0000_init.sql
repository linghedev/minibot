CREATE TABLE "invites" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" text
);
--> statement-breakpoint
CREATE TABLE "password_resets" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "machines" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"os" text NOT NULL,
	"arch" text NOT NULL,
	"runner_version" text NOT NULL,
	"is_host" boolean DEFAULT false NOT NULL,
	"workspace" boolean DEFAULT false NOT NULL,
	"credential_hash" text NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bots" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"machine_id" text,
	"workspace_assignment" text DEFAULT 'default' NOT NULL,
	"prompt" text DEFAULT '' NOT NULL,
	"model" text,
	"thinking" text DEFAULT 'high' NOT NULL,
	"memory" text DEFAULT '' NOT NULL,
	"memory_revision" integer DEFAULT 0 NOT NULL,
	"memory_updated_at" timestamp with time zone,
	"avatar_shape" text,
	"avatar_color" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channels" (
	"id" text PRIMARY KEY NOT NULL,
	"bot_id" text,
	"name" text,
	"restrict_bots" boolean DEFAULT false NOT NULL,
	"restrict_users" boolean DEFAULT false NOT NULL,
	"auto_reply" boolean DEFAULT false NOT NULL,
	"lead_bot_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channels_bot_id_unique" UNIQUE("bot_id"),
	CONSTRAINT "channels_kind_check" CHECK (("channels"."bot_id" is null) <> ("channels"."name" is null)),
	CONSTRAINT "channels_group_lead_check" CHECK ("channels"."bot_id" is null or "channels"."lead_bot_id" is null),
	CONSTRAINT "channels_auto_reply_check" CHECK (not "channels"."auto_reply" or ("channels"."bot_id" is null and "channels"."lead_bot_id" is null))
);
--> statement-breakpoint
CREATE TABLE "chat_members" (
	"channel_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "chat_members_channel_id_bot_id_pk" PRIMARY KEY("channel_id","bot_id")
);
--> statement-breakpoint
CREATE TABLE "chat_reads" (
	"user_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"message_id" text,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "chat_reads_user_id_channel_id_pk" PRIMARY KEY("user_id","channel_id")
);
--> statement-breakpoint
CREATE TABLE "chat_users" (
	"channel_id" text NOT NULL,
	"user_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "chat_users_channel_id_user_id_pk" PRIMARY KEY("channel_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"author_kind" text NOT NULL,
	"author_id" text NOT NULL,
	"client_message_id" text,
	"device_targets" jsonb,
	"routine_id" text,
	"routine_name" text,
	"routine_via" text,
	"fire_id" text,
	"im_source" jsonb,
	"reference" jsonb,
	"mentions" jsonb,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"run_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_run_id_unique" UNIQUE("run_id"),
	CONSTRAINT "messages_author_kind_check" CHECK ("messages"."author_kind" in ('member', 'bot', 'routine')),
	CONSTRAINT "messages_routine_check" CHECK (("messages"."author_kind" = 'routine') = ("messages"."routine_id" is not null and "messages"."routine_name" is not null and "messages"."routine_via" in ('schedule', 'webhook', 'manual')))
);
--> statement-breakpoint
CREATE TABLE "pending_group_messages" (
	"message_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"session_id" text NOT NULL,
	"workspace_id" text,
	"memory_revision" integer,
	"model_ref" text,
	"origin" jsonb,
	"bot_id" text NOT NULL,
	"machine_id" text,
	"status" text DEFAULT 'running' NOT NULL,
	"error" text,
	"result_unsaved" boolean DEFAULT false NOT NULL,
	"fire_id" text,
	"context_samples" jsonb,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "runs_status_check" CHECK ("runs"."status" in ('running', 'succeeded', 'partial', 'failed', 'cancelled'))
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
CREATE TABLE "routines" (
	"id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"name" text NOT NULL,
	"instruction" text NOT NULL,
	"mention_bot_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"cron" text,
	"cron_text" text,
	"once_at" timestamp with time zone,
	"timezone" text,
	"watch" jsonb,
	"webhook_token" text,
	"channel_id" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"next_at" timestamp with time zone,
	"next_revision" integer,
	"next_timezone" text,
	"last_at" timestamp with time zone,
	"last_status" text,
	"last_fire_id" text,
	"count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routines_webhook_token_unique" UNIQUE("webhook_token"),
	CONSTRAINT "routines_trigger_check" CHECK (("routines"."cron" is not null or "routines"."once_at" is not null or "routines"."webhook_token" is not null) and not ("routines"."cron" is not null and "routines"."once_at" is not null)),
	CONSTRAINT "routines_watch_check" CHECK ("routines"."watch" is null or ("routines"."cron" is not null and "routines"."webhook_token" is null))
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
CREATE TABLE "settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"team_memory" text DEFAULT '' NOT NULL,
	"team_memory_updated_at" timestamp with time zone,
	"team_memory_updated_by" text,
	"web_tools" jsonb,
	"default_model" text,
	"default_timezone" text NOT NULL,
	"host_bot_created" boolean DEFAULT false NOT NULL,
	CONSTRAINT "settings_single_row_check" CHECK ("settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "archived_run_usage" (
	"run_id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"model_ref" text,
	"routine_id" text,
	"started_at" timestamp with time zone NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer NOT NULL,
	"cache_write_tokens" integer NOT NULL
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
CREATE TABLE "deliverables" (
	"id" text PRIMARY KEY NOT NULL,
	"file_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"channel_id" text,
	"message_id" text,
	"run_id" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deliverables_file_id_unique" UNIQUE("file_id")
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"uploaded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_attachments" (
	"message_id" text NOT NULL,
	"file_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "message_attachments_message_id_position_pk" PRIMARY KEY("message_id","position"),
	CONSTRAINT "message_attachments_file_id_unique" UNIQUE("file_id")
);
--> statement-breakpoint
CREATE TABLE "skill_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"call_id" text NOT NULL,
	"member_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"content" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"owner" text,
	"revision" integer,
	"previous" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "skill_drafts_state" CHECK ("skill_drafts"."state" in ('pending','saved','discarded','undone')),
	CONSTRAINT "skill_drafts_owner" CHECK ("skill_drafts"."owner" in ('team','bot'))
);
--> statement-breakpoint
CREATE TABLE "skill_files" (
	"skill_id" text NOT NULL,
	"path" text NOT NULL,
	"size" integer NOT NULL,
	"executable" boolean DEFAULT false NOT NULL,
	"content" "bytea" NOT NULL,
	CONSTRAINT "skill_files_skill_id_path_pk" PRIMARY KEY("skill_id","path")
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_bot_id" text,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"version" text DEFAULT '' NOT NULL,
	"size" integer DEFAULT 0 NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connection_secrets" (
	"connection_id" text NOT NULL,
	"name" text NOT NULL,
	"value" text NOT NULL,
	"filled_by" text,
	"filled_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connection_secrets_connection_id_name_pk" PRIMARY KEY("connection_id","name")
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_bot_id" text,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"access_version" text DEFAULT '' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_results" (
	"id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"session_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"access_version" text NOT NULL,
	"tool" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_assets" (
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"notes" text NOT NULL,
	"parameters" jsonb NOT NULL,
	"digest" text NOT NULL,
	"component" jsonb,
	"template" jsonb,
	"disabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_assets_kind_name_version_pk" PRIMARY KEY("kind","name","version")
);
--> statement-breakpoint
CREATE TABLE "doc_bindings" (
	"doc_id" text NOT NULL,
	"alias" text NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "doc_bindings_doc_id_alias_pk" PRIMARY KEY("doc_id","alias")
);
--> statement-breakpoint
CREATE TABLE "doc_commits" (
	"doc_id" text NOT NULL,
	"seq" integer NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"key" text NOT NULL,
	"digest" text NOT NULL,
	"delta" jsonb NOT NULL,
	"inverse" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_commits_doc_id_seq_pk" PRIMARY KEY("doc_id","seq")
);
--> statement-breakpoint
CREATE TABLE "doc_datasets" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"owner" text,
	"columns" json NOT NULL,
	"access" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_nodes" (
	"doc_id" text NOT NULL,
	"node_id" text NOT NULL,
	"node" jsonb NOT NULL,
	CONSTRAINT "doc_nodes_doc_id_node_id_pk" PRIMARY KEY("doc_id","node_id")
);
--> statement-breakpoint
CREATE TABLE "doc_origins" (
	"doc_id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"snapshot" json NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_publications" (
	"doc_id" text NOT NULL,
	"seq" integer NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"summary" text NOT NULL,
	"snapshot" json NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_publications_doc_id_seq_pk" PRIMARY KEY("doc_id","seq")
);
--> statement-breakpoint
CREATE TABLE "doc_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"doc_id" text NOT NULL,
	"node_id" text NOT NULL,
	"row_id" text,
	"binding_hash" text,
	"version" integer NOT NULL,
	"action_id" text NOT NULL,
	"definition" jsonb NOT NULL,
	"inputs" jsonb NOT NULL,
	"actor" text NOT NULL,
	"key" text NOT NULL,
	"digest" text NOT NULL,
	"target" text,
	"share_id" text,
	"run_id" text,
	"status" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_routines" (
	"routine_id" text PRIMARY KEY NOT NULL,
	"doc_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_rows" (
	"source" text NOT NULL,
	"row_id" text NOT NULL,
	"position" serial NOT NULL,
	"version" integer NOT NULL,
	"values" jsonb,
	CONSTRAINT "doc_rows_source_row_id_pk" PRIMARY KEY("source","row_id")
);
--> statement-breakpoint
CREATE TABLE "doc_rules" (
	"doc_id" text NOT NULL,
	"name" text NOT NULL,
	"matched" boolean NOT NULL,
	"last_at" timestamp with time zone,
	CONSTRAINT "doc_rules_doc_id_name_pk" PRIMARY KEY("doc_id","name")
);
--> statement-breakpoint
CREATE TABLE "doc_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"doc_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"label" text NOT NULL,
	"password_hash" text,
	"require_login" boolean NOT NULL,
	"seq" integer,
	"scope" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "doc_shares_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"maintainer" text,
	"manifest" jsonb NOT NULL,
	"seq" integer NOT NULL,
	"access" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	"trashed_at" timestamp with time zone,
	"creation_key" text,
	"creation_hash" text,
	CONSTRAINT "documents_creation_key_unique" UNIQUE("creation_key")
);
--> statement-breakpoint
CREATE TABLE "device_calls" (
	"job_id" text NOT NULL,
	"call_id" text NOT NULL,
	"operation_id" text NOT NULL,
	CONSTRAINT "device_calls_job_id_call_id_pk" PRIMARY KEY("job_id","call_id")
);
--> statement-breakpoint
CREATE TABLE "device_grants" (
	"id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"member_id" text,
	"bot_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"routine_id" text,
	"machine_id" text NOT NULL,
	"body" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_operations" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"device_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"member_id" text,
	"routine_id" text,
	"via" text,
	"action" text NOT NULL,
	"scope" text NOT NULL,
	"request_hash" text NOT NULL,
	"policy_version" text NOT NULL,
	"device_version" integer NOT NULL,
	"version" text,
	"expires_at" timestamp with time zone NOT NULL,
	"grant_id" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"status" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "device_pairs" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"os" text NOT NULL,
	"credential_hash" text NOT NULL,
	"policy" jsonb NOT NULL,
	"enabled" jsonb NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "im_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"sender" text NOT NULL,
	"member_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "im_accounts_scope_sender_unique" UNIQUE("scope","sender"),
	CONSTRAINT "im_accounts_scope_member_id_unique" UNIQUE("scope","member_id")
);
--> statement-breakpoint
CREATE TABLE "im_apps" (
	"id" text PRIMARY KEY NOT NULL,
	"bot_id" text NOT NULL,
	"platform" text NOT NULL,
	"identity" text NOT NULL,
	"name" text NOT NULL,
	"url" text,
	"credentials" jsonb,
	"version" text NOT NULL,
	"cursor" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "im_codes" (
	"hash" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"member_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "im_codes_app_id_member_id_unique" UNIQUE("app_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "im_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"logical_key" text NOT NULL,
	"app_id" text NOT NULL,
	"version" text NOT NULL,
	"place_id" text NOT NULL,
	"source" jsonb NOT NULL,
	"draft_id" text,
	"run_id" text,
	"message_id" text,
	"account_id" text,
	"recipient" text,
	"reply_to" text,
	"text" text NOT NULL,
	"file_id" text,
	"file_name" text,
	"kind" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"external_id" text,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "im_deliveries_logical_key_unique" UNIQUE("logical_key"),
	CONSTRAINT "im_deliveries_draft_id_unique" UNIQUE("draft_id")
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
CREATE TABLE "im_inbound" (
	"id" text PRIMARY KEY NOT NULL,
	"place_id" text NOT NULL,
	"version" text NOT NULL,
	"external_id" text NOT NULL,
	"account_id" text,
	"message_id" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	CONSTRAINT "im_inbound_place_id_external_id_unique" UNIQUE("place_id","external_id"),
	CONSTRAINT "im_inbound_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
CREATE TABLE "im_inputs" (
	"delivery" text,
	"run_id" text NOT NULL,
	"message_id" text NOT NULL,
	"place_id" text,
	CONSTRAINT "im_inputs_run_id_message_id_pk" PRIMARY KEY("run_id","message_id"),
	CONSTRAINT "im_inputs_delivery_check" CHECK ("im_inputs"."delivery" in ('pending', 'accepted', 'applied'))
);
--> statement-breakpoint
CREATE TABLE "im_places" (
	"id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"peer" text NOT NULL,
	"is_group" boolean NOT NULL,
	"thread" text NOT NULL,
	"name" text NOT NULL,
	"topic" text,
	"approved" boolean DEFAULT false NOT NULL,
	"approval_revision" integer DEFAULT 0 NOT NULL,
	"account_id" text,
	CONSTRAINT "im_places_app_id_is_group_peer_thread_unique" UNIQUE("app_id","is_group","peer","thread")
);
--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_used_by_users_id_fk" FOREIGN KEY ("used_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bots" ADD CONSTRAINT "bots_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_lead_bot_id_bots_id_fk" FOREIGN KEY ("lead_bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reads" ADD CONSTRAINT "chat_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reads" ADD CONSTRAINT "chat_reads_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reads" ADD CONSTRAINT "chat_reads_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_users" ADD CONSTRAINT "chat_users_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_users" ADD CONSTRAINT "chat_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_group_messages" ADD CONSTRAINT "pending_group_messages_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routine_occurrences" ADD CONSTRAINT "routine_occurrences_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routine_occurrences" ADD CONSTRAINT "routine_occurrences_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_watch_states" ADD CONSTRAINT "source_watch_states_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_team_memory_updated_by_bots_id_fk" FOREIGN KEY ("team_memory_updated_by") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_usage_reminders" ADD CONSTRAINT "bot_usage_reminders_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_drafts" ADD CONSTRAINT "skill_drafts_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_files" ADD CONSTRAINT "skill_files_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_owner_bot_id_bots_id_fk" FOREIGN KEY ("owner_bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_updated_by_bots_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_secrets" ADD CONSTRAINT "connection_secrets_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_secrets" ADD CONSTRAINT "connection_secrets_filled_by_users_id_fk" FOREIGN KEY ("filled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_owner_bot_id_bots_id_fk" FOREIGN KEY ("owner_bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_updated_by_bots_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_results" ADD CONSTRAINT "mcp_results_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_results" ADD CONSTRAINT "mcp_results_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_bindings" ADD CONSTRAINT "doc_bindings_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_bindings" ADD CONSTRAINT "doc_bindings_source_doc_datasets_id_fk" FOREIGN KEY ("source") REFERENCES "public"."doc_datasets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_commits" ADD CONSTRAINT "doc_commits_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_datasets" ADD CONSTRAINT "doc_datasets_owner_documents_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_nodes" ADD CONSTRAINT "doc_nodes_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_origins" ADD CONSTRAINT "doc_origins_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_publications" ADD CONSTRAINT "doc_publications_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_requests" ADD CONSTRAINT "doc_requests_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_requests" ADD CONSTRAINT "doc_requests_share_id_doc_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."doc_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_routines" ADD CONSTRAINT "doc_routines_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_rows" ADD CONSTRAINT "doc_rows_source_doc_datasets_id_fk" FOREIGN KEY ("source") REFERENCES "public"."doc_datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_rules" ADD CONSTRAINT "doc_rules_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_shares" ADD CONSTRAINT "doc_shares_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_calls" ADD CONSTRAINT "device_calls_operation_id_device_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."device_operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_chat_id_channels_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_pairs" ADD CONSTRAINT "device_pairs_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_accounts" ADD CONSTRAINT "im_accounts_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_apps" ADD CONSTRAINT "im_apps_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_codes" ADD CONSTRAINT "im_codes_app_id_im_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."im_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_codes" ADD CONSTRAINT "im_codes_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_app_id_im_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."im_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_place_id_im_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."im_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_draft_id_im_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."im_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_account_id_im_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."im_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_event_id_im_inbound_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."im_inbound"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_drafts" ADD CONSTRAINT "im_drafts_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inbound" ADD CONSTRAINT "im_inbound_place_id_im_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."im_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inbound" ADD CONSTRAINT "im_inbound_account_id_im_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."im_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inbound" ADD CONSTRAINT "im_inbound_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inputs" ADD CONSTRAINT "im_inputs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inputs" ADD CONSTRAINT "im_inputs_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inputs" ADD CONSTRAINT "im_inputs_place_id_im_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."im_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_places" ADD CONSTRAINT "im_places_app_id_im_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."im_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_places" ADD CONSTRAINT "im_places_account_id_im_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."im_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "password_resets_user_idx" ON "password_resets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bots_name_unique" ON "bots" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "bots_machine_idx" ON "bots" USING btree ("machine_id");--> statement-breakpoint
CREATE INDEX "channels_lead_bot_idx" ON "channels" USING btree ("lead_bot_id") WHERE "channels"."lead_bot_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_members_bot_idx" ON "chat_members" USING btree ("bot_id");--> statement-breakpoint
CREATE INDEX "chat_users_user_idx" ON "chat_users" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_sender_request_idx" ON "messages" USING btree ("author_id","client_message_id") WHERE "messages"."client_message_id" is not null;--> statement-breakpoint
CREATE INDEX "messages_channel_time_idx" ON "messages" USING btree ("channel_id","created_at","id");--> statement-breakpoint
CREATE INDEX "messages_fire_idx" ON "messages" USING btree ("fire_id") WHERE "messages"."fire_id" is not null;--> statement-breakpoint
CREATE INDEX "runs_bot_time_idx" ON "runs" USING btree ("bot_id","started_at");--> statement-breakpoint
CREATE INDEX "runs_channel_idx" ON "runs" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "runs_machine_time_idx" ON "runs" USING btree ("machine_id","started_at");--> statement-breakpoint
CREATE INDEX "runs_running_idx" ON "runs" USING btree ("bot_id","channel_id") WHERE "runs"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "handoffs_parent_bot_idx" ON "handoffs" USING btree ("parent_id","bot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "handoffs_trigger_bot_idx" ON "handoffs" USING btree ("trigger_id","bot_id");--> statement-breakpoint
CREATE INDEX "handoffs_pending_idx" ON "handoffs" USING btree ("channel_id","parent_id") WHERE "handoffs"."report_back" and "handoffs"."report_run_id" is null and "handoffs"."report_error" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "routine_occurrences_schedule_idx" ON "routine_occurrences" USING btree ("routine_id","revision","scheduled_at");--> statement-breakpoint
CREATE INDEX "routine_occurrences_bot_idx" ON "routine_occurrences" USING btree ("bot_id","position");--> statement-breakpoint
CREATE INDEX "routine_occurrences_routine_idx" ON "routine_occurrences" USING btree ("routine_id","position");--> statement-breakpoint
CREATE INDEX "routines_bot_idx" ON "routines" USING btree ("bot_id");--> statement-breakpoint
CREATE INDEX "archived_run_usage_time_idx" ON "archived_run_usage" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "selection_usage_time_idx" ON "selection_usage" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "deliverables_bot_time_idx" ON "deliverables" USING btree ("bot_id","created_at");--> statement-breakpoint
CREATE INDEX "deliverables_time_idx" ON "deliverables" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_drafts_run_call" ON "skill_drafts" USING btree ("run_id","call_id");--> statement-breakpoint
CREATE UNIQUE INDEX "skills_owner_name_unique" ON "skills" USING btree (coalesce("owner_bot_id", ''),"name");--> statement-breakpoint
CREATE UNIQUE INDEX "connections_owner_name_unique" ON "connections" USING btree (coalesce("owner_bot_id", ''),"name");--> statement-breakpoint
CREATE INDEX "mcp_results_session" ON "mcp_results" USING btree ("bot_id","session_id","created_at");--> statement-breakpoint
CREATE INDEX "mcp_results_expiry" ON "mcp_results" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_binding_idx" ON "doc_bindings" USING btree ("source","doc_id");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_commit_key_idx" ON "doc_commits" USING btree ("doc_id","key");--> statement-breakpoint
CREATE INDEX "doc_datasets_owner_idx" ON "doc_datasets" USING btree ("owner");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_request_key_idx" ON "doc_requests" USING btree ("doc_id","actor","key");--> statement-breakpoint
CREATE INDEX "doc_requests_status_idx" ON "doc_requests" USING btree ("doc_id","status");--> statement-breakpoint
CREATE INDEX "doc_requests_run_idx" ON "doc_requests" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "doc_routines_doc_idx" ON "doc_routines" USING btree ("doc_id");--> statement-breakpoint
CREATE INDEX "doc_rows_page_idx" ON "doc_rows" USING btree ("source","position");--> statement-breakpoint
CREATE INDEX "doc_shares_doc_idx" ON "doc_shares" USING btree ("doc_id");--> statement-breakpoint
CREATE INDEX "documents_listing_idx" ON "documents" USING btree ("trashed_at","delivered_at");--> statement-breakpoint
CREATE INDEX "device_grants_device_idx" ON "device_grants" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "device_grants_routine_idx" ON "device_grants" USING btree ("routine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "device_operations_job_tool_idx" ON "device_operations" USING btree ("job_id","tool_call_id");--> statement-breakpoint
CREATE INDEX "device_operations_owner_idx" ON "device_operations" USING btree ("owner_id","device_id","created_at");--> statement-breakpoint
CREATE INDEX "device_operations_routine_idx" ON "device_operations" USING btree ("routine_id");--> statement-breakpoint
CREATE INDEX "device_pairs_owner_idx" ON "device_pairs" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "devices_owner_idx" ON "devices" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "im_active_identity" ON "im_apps" USING btree ("platform","identity") WHERE "im_apps"."credentials" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "im_active_bot" ON "im_apps" USING btree ("bot_id","platform") WHERE "im_apps"."credentials" is not null;--> statement-breakpoint
CREATE INDEX "im_deliveries_state_next_at_index" ON "im_deliveries" USING btree ("state","next_at");--> statement-breakpoint
CREATE INDEX "im_deliveries_place_id_created_at_index" ON "im_deliveries" USING btree ("place_id","created_at");--> statement-breakpoint
CREATE INDEX "im_drafts_state_created_at_index" ON "im_drafts" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "im_inbound_state_created_at_index" ON "im_inbound" USING btree ("state","created_at");