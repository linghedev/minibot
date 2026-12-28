CREATE TABLE "milestones" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"target_date" date NOT NULL,
	"owner_id" text,
	"description" text NOT NULL,
	"status" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;