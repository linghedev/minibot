ALTER TABLE "messages" ADD COLUMN "edit_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "recalled" boolean DEFAULT false NOT NULL;