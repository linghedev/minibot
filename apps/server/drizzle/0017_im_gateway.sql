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
	CONSTRAINT "im_deliveries_logical_key_unique" UNIQUE("logical_key")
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
	"run_id" text NOT NULL,
	"message_id" text NOT NULL,
	"place_id" text,
	CONSTRAINT "im_inputs_run_id_message_id_pk" PRIMARY KEY("run_id","message_id")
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
	"account_id" text,
	CONSTRAINT "im_places_app_id_is_group_peer_thread_unique" UNIQUE("app_id","is_group","peer","thread")
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "im_source" jsonb;--> statement-breakpoint
ALTER TABLE "im_accounts" ADD CONSTRAINT "im_accounts_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_apps" ADD CONSTRAINT "im_apps_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_codes" ADD CONSTRAINT "im_codes_app_id_im_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."im_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_codes" ADD CONSTRAINT "im_codes_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_app_id_im_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."im_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_place_id_im_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."im_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_deliveries" ADD CONSTRAINT "im_deliveries_account_id_im_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."im_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inbound" ADD CONSTRAINT "im_inbound_place_id_im_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."im_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inbound" ADD CONSTRAINT "im_inbound_account_id_im_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."im_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inbound" ADD CONSTRAINT "im_inbound_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inputs" ADD CONSTRAINT "im_inputs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inputs" ADD CONSTRAINT "im_inputs_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_inputs" ADD CONSTRAINT "im_inputs_place_id_im_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."im_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_places" ADD CONSTRAINT "im_places_app_id_im_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."im_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "im_places" ADD CONSTRAINT "im_places_account_id_im_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."im_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "im_active_identity" ON "im_apps" USING btree ("platform","identity") WHERE "im_apps"."credentials" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "im_active_bot" ON "im_apps" USING btree ("bot_id","platform") WHERE "im_apps"."credentials" is not null;--> statement-breakpoint
CREATE INDEX "im_deliveries_state_next_at_index" ON "im_deliveries" USING btree ("state","next_at");--> statement-breakpoint
CREATE INDEX "im_deliveries_place_id_created_at_index" ON "im_deliveries" USING btree ("place_id","created_at");--> statement-breakpoint
CREATE INDEX "im_inbound_state_created_at_index" ON "im_inbound" USING btree ("state","created_at");