CREATE TABLE "daily_standups" (
	"day" date NOT NULL,
	"member_id" text NOT NULL,
	"name" text NOT NULL,
	"yesterday" text NOT NULL,
	"today" text NOT NULL,
	"blockers" text NOT NULL,
	CONSTRAINT "daily_standups_day_member_id_pk" PRIMARY KEY("day","member_id")
);
