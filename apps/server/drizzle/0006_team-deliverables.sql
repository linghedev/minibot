-- 旧成果只记了交付者的 id，用迁移时的 Bot 名称补齐署名。
ALTER TABLE "deliverables" ADD COLUMN "bot_name" text;--> statement-breakpoint
UPDATE "deliverables" AS d
SET "bot_name" = b."name"
FROM "bots" AS b
WHERE d."bot_id" = b."id";--> statement-breakpoint
ALTER TABLE "deliverables" ALTER COLUMN "bot_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "deliverables" DROP CONSTRAINT "deliverables_bot_id_bots_id_fk";
