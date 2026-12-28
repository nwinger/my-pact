ALTER TYPE "public"."notification_type" ADD VALUE 'keeper_named';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'pact_proposed';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'pact_accepted';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'pact_voided';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'pact_finished';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'progress_added';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'miss_corrected';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'nudge';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'friend_left';--> statement-breakpoint
ALTER TYPE "public"."pact_type" ADD VALUE 'once';--> statement-breakpoint
CREATE TABLE "nudges" (
	"pact_id" uuid NOT NULL,
	"date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nudges_pact_id_date_pk" PRIMARY KEY("pact_id","date")
);
--> statement-breakpoint
CREATE TABLE "request_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"window_start" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "pacts" ALTER COLUMN "end_date" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pacts" ALTER COLUMN "goal_target" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "check_ins" ADD COLUMN "by_sweep" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "data" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pacts" ADD COLUMN "end_is_fixed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pacts" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "reminders_enabled" boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "miss_notice" text DEFAULT 'now';--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "nudges" ADD CONSTRAINT "nudges_pact_id_pacts_id_fk" FOREIGN KEY ("pact_id") REFERENCES "public"."pacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_provider_account_unique" ON "account" USING btree ("provider_id","account_id");