SET LOCAL lock_timeout = '2s';--> statement-breakpoint
ALTER TABLE "progress_records" ADD COLUMN "completed_activities" integer, ADD COLUMN "last_activity_at" timestamp with time zone;--> statement-breakpoint
CREATE TEMP TABLE "course_record_backfill" ON COMMIT DROP AS
  SELECT pr."org_id", pr."org_user_id", a."course_id",
    min(pr."started_at") AS "started_at",
    min(pr."created_at") AS "created_at",
    max(pr."updated_at") AS "last_activity_at",
    (count(*) FILTER (
      WHERE pr."completed_at" IS NOT NULL
        AND (a."settings" -> 'published') IS DISTINCT FROM 'false'::jsonb
    ))::int AS "completed_activities"
  FROM "progress_records" pr
  JOIN "activities" a ON a."org_id" = pr."org_id" AND a."id" = pr."target_id"
  WHERE pr."target_type" = 'activity'
  GROUP BY pr."org_id", pr."org_user_id", a."course_id";--> statement-breakpoint
UPDATE "progress_records" cr
  SET "completed_activities" = coalesce(b."completed_activities", 0),
      "last_activity_at" = greatest(b."last_activity_at", cr."updated_at")
  FROM "progress_records" c
  LEFT JOIN "course_record_backfill" b
    ON b."org_id" = c."org_id" AND b."org_user_id" = c."org_user_id" AND b."course_id" = c."target_id"
  WHERE c."target_type" = 'course' AND cr."org_id" = c."org_id" AND cr."id" = c."id";--> statement-breakpoint
INSERT INTO "progress_records" ("org_id", "id", "org_user_id", "target_type", "target_id", "started_at", "completed_activities", "last_activity_at", "created_at", "updated_at")
  SELECT b."org_id", 'prg_' || replace(gen_random_uuid()::text, '-', ''), b."org_user_id", 'course', b."course_id",
    b."started_at", b."completed_activities", b."last_activity_at", b."created_at", b."last_activity_at"
  FROM "course_record_backfill" b
  ON CONFLICT ("org_id", "org_user_id", "target_type", "target_id") DO NOTHING;--> statement-breakpoint
CREATE INDEX "activities_course_idx" ON "activities" USING btree ("org_id","course_id");--> statement-breakpoint
CREATE INDEX "entitlements_content_status_idx" ON "entitlements" USING btree ("org_id","content_id","status","expires_at");--> statement-breakpoint
DROP INDEX "entitlements_content_idx";
