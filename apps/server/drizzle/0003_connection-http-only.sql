-- 不再支持本机命令类型的连接：已有的连同它们的凭证（外键级联）一起删掉，否则下面 url 设成非空会失败。
DELETE FROM "connections" WHERE "transport" = 'stdio';--> statement-breakpoint
ALTER TABLE "connections" DROP CONSTRAINT "connections_transport_check";--> statement-breakpoint
ALTER TABLE "connections" DROP CONSTRAINT "connections_transport_fields_check";--> statement-breakpoint
ALTER TABLE "connections" ALTER COLUMN "url" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "connections" DROP COLUMN "transport";--> statement-breakpoint
ALTER TABLE "connections" DROP COLUMN "command";--> statement-breakpoint
ALTER TABLE "connections" DROP COLUMN "args";--> statement-breakpoint
ALTER TABLE "connections" DROP COLUMN "env";