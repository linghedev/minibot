ALTER TABLE "machines" ADD COLUMN "workspace" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bots" ADD COLUMN "workspace_assignment" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
UPDATE "machines" SET "workspace" = true WHERE "is_host" = true;--> statement-breakpoint
UPDATE "bots" SET "workspace_assignment" = 'assigned' WHERE "machine_id" IS NOT NULL;
