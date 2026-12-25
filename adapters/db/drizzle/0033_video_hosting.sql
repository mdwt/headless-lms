CREATE TABLE "asset_usage_reports" (
	"org_id" text NOT NULL,
	"host" text NOT NULL,
	"day" date NOT NULL,
	"videos" integer NOT NULL,
	"stored_seconds" double precision NOT NULL,
	"stored_bytes" bigint NOT NULL,
	"provider_delivered_seconds" double precision,
	"provider_stored_seconds" double precision,
	"provider_stored_bytes" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_usage_reports_org_id_host_day_pk" PRIMARY KEY("org_id","host","day")
);
--> statement-breakpoint
ALTER TABLE "progress_records" ADD COLUMN "media" jsonb;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "host" text DEFAULT 'storage' NOT NULL;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "duration_seconds" double precision;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "processing_percent" integer;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "upload_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "asset_usage_reports" ADD CONSTRAINT "asset_usage_reports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_video_refresh_idx" ON "assets" USING btree ("host","status","checked_at") WHERE "assets"."host" <> 'storage' and "assets"."status" in ('pending', 'processing');--> statement-breakpoint
CREATE INDEX "assets_video_host_key_idx" ON "assets" USING btree ("host","key") WHERE "assets"."host" <> 'storage';