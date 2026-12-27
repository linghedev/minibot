ALTER TABLE "channels" ADD COLUMN "restrict_bots" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "channels" SET "restrict_bots" = true WHERE EXISTS (SELECT 1 FROM "chat_members" WHERE "chat_members"."channel_id" = "channels"."id");
