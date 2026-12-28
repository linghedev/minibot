CREATE TABLE "team_handoffs" (
	"id" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"sender" text NOT NULL,
	"task" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "team_role" jsonb;--> statement-breakpoint
ALTER TABLE "bots" ADD COLUMN "team_role" jsonb;--> statement-breakpoint
ALTER TABLE "team_handoffs" ADD CONSTRAINT "team_handoffs_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;