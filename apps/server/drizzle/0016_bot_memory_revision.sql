ALTER TABLE "bots" ADD COLUMN "memory_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "memory_revision" integer;