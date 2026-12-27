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
ALTER TABLE "connections" ADD COLUMN "access_version" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_results" ADD CONSTRAINT "mcp_results_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_results" ADD CONSTRAINT "mcp_results_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_results_session" ON "mcp_results" USING btree ("bot_id","session_id","created_at");--> statement-breakpoint
CREATE INDEX "mcp_results_expiry" ON "mcp_results" USING btree ("created_at");