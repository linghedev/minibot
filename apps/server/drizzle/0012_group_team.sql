CREATE TABLE "chat_members" (
	"channel_id" text NOT NULL,
	"bot_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "chat_members_channel_id_bot_id_pk" PRIMARY KEY("channel_id","bot_id")
);
--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "lead_bot_id" text;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_members_bot_idx" ON "chat_members" USING btree ("bot_id");--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_lead_bot_id_bots_id_fk" FOREIGN KEY ("lead_bot_id") REFERENCES "public"."bots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channels_lead_bot_idx" ON "channels" USING btree ("lead_bot_id") WHERE "channels"."lead_bot_id" is not null;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_group_lead_check" CHECK ("channels"."bot_id" is null or "channels"."lead_bot_id" is null);