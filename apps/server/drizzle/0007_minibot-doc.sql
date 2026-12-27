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
	"columns" jsonb NOT NULL,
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
CREATE TABLE "doc_publications" (
	"doc_id" text NOT NULL,
	"seq" integer NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"summary" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_publications_doc_id_seq_pk" PRIMARY KEY("doc_id","seq")
);
--> statement-breakpoint
CREATE TABLE "doc_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"doc_id" text NOT NULL,
	"node_id" text NOT NULL,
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
ALTER TABLE "doc_bindings" ADD CONSTRAINT "doc_bindings_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_bindings" ADD CONSTRAINT "doc_bindings_source_doc_datasets_id_fk" FOREIGN KEY ("source") REFERENCES "public"."doc_datasets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_commits" ADD CONSTRAINT "doc_commits_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_datasets" ADD CONSTRAINT "doc_datasets_owner_documents_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_nodes" ADD CONSTRAINT "doc_nodes_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_publications" ADD CONSTRAINT "doc_publications_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_requests" ADD CONSTRAINT "doc_requests_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_requests" ADD CONSTRAINT "doc_requests_share_id_doc_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."doc_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_routines" ADD CONSTRAINT "doc_routines_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "public"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_rows" ADD CONSTRAINT "doc_rows_source_doc_datasets_id_fk" FOREIGN KEY ("source") REFERENCES "public"."doc_datasets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_rules" ADD CONSTRAINT "doc_rules_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_shares" ADD CONSTRAINT "doc_shares_doc_id_documents_id_fk" FOREIGN KEY ("doc_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "doc_binding_idx" ON "doc_bindings" USING btree ("source","doc_id");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_commit_key_idx" ON "doc_commits" USING btree ("doc_id","key");--> statement-breakpoint
CREATE INDEX "doc_datasets_owner_idx" ON "doc_datasets" USING btree ("owner");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_request_key_idx" ON "doc_requests" USING btree ("doc_id","actor","key");--> statement-breakpoint
CREATE INDEX "doc_requests_status_idx" ON "doc_requests" USING btree ("doc_id","status");--> statement-breakpoint
CREATE INDEX "doc_requests_run_idx" ON "doc_requests" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "doc_routines_doc_idx" ON "doc_routines" USING btree ("doc_id");--> statement-breakpoint
CREATE INDEX "doc_rows_page_idx" ON "doc_rows" USING btree ("source","position");--> statement-breakpoint
CREATE INDEX "doc_shares_doc_idx" ON "doc_shares" USING btree ("doc_id");--> statement-breakpoint
CREATE INDEX "documents_listing_idx" ON "documents" USING btree ("trashed_at","delivered_at");