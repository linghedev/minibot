-- 旧库里可能还留着离线机器的最后一份副本。归档只供人工查阅，新安装不建归档表。
LOCK TABLE "machines" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "machines" WHERE "ledger" <> '' OR "ledger_synced_at" IS NOT NULL) THEN
    CREATE TABLE "machine_ledger_archive" AS
      SELECT "id" AS "machine_id", "name" AS "machine_name", "ledger", "ledger_synced_at"
      FROM "machines"
      WHERE "ledger" <> '' OR "ledger_synced_at" IS NOT NULL;
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "machines" DROP COLUMN "ledger";--> statement-breakpoint
ALTER TABLE "machines" DROP COLUMN "ledger_synced_at";
