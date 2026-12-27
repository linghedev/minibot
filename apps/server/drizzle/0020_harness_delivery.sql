ALTER TABLE "runs" DROP CONSTRAINT "runs_status_check";--> statement-breakpoint
ALTER TABLE "im_inputs" ADD COLUMN "delivery" text;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_status_check" CHECK ("runs"."status" in ('running', 'succeeded', 'partial', 'failed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "im_inputs" ADD CONSTRAINT "im_inputs_delivery_check" CHECK ("im_inputs"."delivery" in ('pending', 'accepted', 'applied'));