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
ALTER TABLE "messages" ADD COLUMN "client_message_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "model_ref" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "origin" jsonb;--> statement-breakpoint
ALTER TABLE "routines" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "device_calls" ADD CONSTRAINT "device_calls_operation_id_device_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."device_operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_chat_id_channels_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_grants" ADD CONSTRAINT "device_grants_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_pairs" ADD CONSTRAINT "device_pairs_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_grants_device_idx" ON "device_grants" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "device_grants_routine_idx" ON "device_grants" USING btree ("routine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "device_operations_job_tool_idx" ON "device_operations" USING btree ("job_id","tool_call_id");--> statement-breakpoint
CREATE INDEX "device_operations_owner_idx" ON "device_operations" USING btree ("owner_id","device_id","created_at");--> statement-breakpoint
CREATE INDEX "device_operations_routine_idx" ON "device_operations" USING btree ("routine_id");--> statement-breakpoint
CREATE INDEX "device_pairs_owner_idx" ON "device_pairs" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "devices_owner_idx" ON "devices" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_sender_request_idx" ON "messages" USING btree ("author_id","client_message_id") WHERE "messages"."client_message_id" is not null;