CREATE TABLE "team_polls" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"creator_id" text NOT NULL,
	"creator" text NOT NULL,
	"question" text NOT NULL,
	"options" text[] NOT NULL,
	"multiple" boolean NOT NULL,
	"anonymous" boolean NOT NULL,
	"deadline" timestamp with time zone,
	"closed" boolean DEFAULT false NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"ballots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_polls" ADD CONSTRAINT "team_polls_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_polls_channel_idx" ON "team_polls" USING btree ("channel_id","created_at");