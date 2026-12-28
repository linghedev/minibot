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
CREATE INDEX "archived_run_usage_time_idx" ON "archived_run_usage" USING btree ("started_at");