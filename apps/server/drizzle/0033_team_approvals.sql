CREATE TABLE "team_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"requester_id" text,
	"approver_id" text,
	"message_id" text,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"opinion" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "team_approvals_status_check" CHECK ("team_approvals"."status" in ('pending','approved','rejected'))
);
--> statement-breakpoint
ALTER TABLE "team_approvals" ADD CONSTRAINT "team_approvals_requester_id_users_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_approvals" ADD CONSTRAINT "team_approvals_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_approvals" ADD CONSTRAINT "team_approvals_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_approvals_requester_idx" ON "team_approvals" USING btree ("requester_id");--> statement-breakpoint
CREATE INDEX "team_approvals_approver_idx" ON "team_approvals" USING btree ("approver_id");