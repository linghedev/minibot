CREATE TABLE "app_events" (
	"id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_releases" (
	"app_id" text NOT NULL,
	"version" integer NOT NULL,
	"summary" text NOT NULL,
	"tools" jsonb NOT NULL,
	"files" jsonb NOT NULL,
	"html" text NOT NULL,
	"code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "app_releases_app_id_version_pk" PRIMARY KEY("app_id","version")
);
--> statement-breakpoint
CREATE TABLE "hosted_apps" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text,
	"bot_id" text,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"backend" text NOT NULL,
	"runtime_backend" text,
	"access" text DEFAULT 'team' NOT NULL,
	"member_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"permissions" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"active_version" integer,
	"preview_version" integer,
	"latest_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hosted_apps_slug_unique" UNIQUE("slug"),
	CONSTRAINT "hosted_apps_access" CHECK ("hosted_apps"."access" in ('private','team','members','public'))
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "app_backend" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "app_events" ADD CONSTRAINT "app_events_app_id_hosted_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."hosted_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_releases" ADD CONSTRAINT "app_releases_app_id_hosted_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."hosted_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hosted_apps" ADD CONSTRAINT "hosted_apps_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hosted_apps" ADD CONSTRAINT "hosted_apps_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_events_recent" ON "app_events" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "hosted_apps_owner" ON "hosted_apps" USING btree ("owner_id");