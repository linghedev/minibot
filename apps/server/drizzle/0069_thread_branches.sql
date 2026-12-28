ALTER TABLE "channels" ADD COLUMN "parent_id" text;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "branch_root" jsonb;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "resolved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_parent_id_channels_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channels_parent_idx" ON "channels" USING btree ("parent_id");