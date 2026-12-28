CREATE TABLE "team_skill_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"skill_id" text NOT NULL,
	"member" text NOT NULL,
	"member_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"fields" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_skills" (
	"id" text PRIMARY KEY NOT NULL,
	"body" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_skill_runs" ADD CONSTRAINT "team_skill_runs_skill_id_team_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."team_skills"("id") ON DELETE no action ON UPDATE no action;