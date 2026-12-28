CREATE TABLE "app_pins" (
	"member_id" text NOT NULL,
	"app_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_pins_member_id_app_id_pk" PRIMARY KEY("member_id","app_id")
);
--> statement-breakpoint
ALTER TABLE "app_pins" ADD CONSTRAINT "app_pins_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_pins" ADD CONSTRAINT "app_pins_app_id_hosted_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."hosted_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_pins_app" ON "app_pins" USING btree ("app_id");