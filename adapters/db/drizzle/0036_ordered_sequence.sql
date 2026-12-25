UPDATE "download_assets" AS "row" SET "seq" = "ordered"."seq"
FROM (
  SELECT "org_id", "id", (row_number() OVER (PARTITION BY "org_id", "download_id" ORDER BY "seq", "id") - 1)::integer AS "seq"
  FROM "download_assets"
) AS "ordered"
WHERE "row"."org_id" = "ordered"."org_id" AND "row"."id" = "ordered"."id" AND "row"."seq" <> "ordered"."seq";--> statement-breakpoint
UPDATE "event_assets" AS "row" SET "seq" = "ordered"."seq"
FROM (
  SELECT "org_id", "id", (row_number() OVER (PARTITION BY "org_id", "event_id" ORDER BY "seq", "id") - 1)::integer AS "seq"
  FROM "event_assets"
) AS "ordered"
WHERE "row"."org_id" = "ordered"."org_id" AND "row"."id" = "ordered"."id" AND "row"."seq" <> "ordered"."seq";--> statement-breakpoint
UPDATE "modules" AS "row" SET "seq" = "ordered"."seq"
FROM (
  SELECT "org_id", "id", (row_number() OVER (PARTITION BY "org_id", "course_id" ORDER BY "seq", "id") - 1)::integer AS "seq"
  FROM "modules"
) AS "ordered"
WHERE "row"."org_id" = "ordered"."org_id" AND "row"."id" = "ordered"."id" AND "row"."seq" <> "ordered"."seq";--> statement-breakpoint
UPDATE "space_links" AS "row" SET "seq" = "ordered"."seq"
FROM (
  SELECT "org_id", "id", (row_number() OVER (PARTITION BY "org_id", "space_id" ORDER BY "seq", "id") - 1)::integer AS "seq"
  FROM "space_links"
) AS "ordered"
WHERE "row"."org_id" = "ordered"."org_id" AND "row"."id" = "ordered"."id" AND "row"."seq" <> "ordered"."seq";--> statement-breakpoint
UPDATE "space_topics" AS "row" SET "seq" = "ordered"."seq"
FROM (
  SELECT "org_id", "id", (row_number() OVER (PARTITION BY "org_id", "space_id" ORDER BY "seq", "id") - 1)::integer AS "seq"
  FROM "space_topics"
) AS "ordered"
WHERE "row"."org_id" = "ordered"."org_id" AND "row"."id" = "ordered"."id" AND "row"."seq" <> "ordered"."seq";--> statement-breakpoint
UPDATE "spaces" AS "row" SET "seq" = "ordered"."seq"
FROM (
  SELECT "org_id", "id", (row_number() OVER (PARTITION BY "org_id", "community_id" ORDER BY "seq", "id") - 1)::integer AS "seq"
  FROM "spaces"
) AS "ordered"
WHERE "row"."org_id" = "ordered"."org_id" AND "row"."id" = "ordered"."id" AND "row"."seq" <> "ordered"."seq";--> statement-breakpoint
ALTER TABLE "download_assets" ADD CONSTRAINT "download_assets_org_id_download_id_seq_unique" UNIQUE("org_id","download_id","seq");--> statement-breakpoint
ALTER TABLE "event_assets" ADD CONSTRAINT "event_assets_org_id_event_id_seq_unique" UNIQUE("org_id","event_id","seq");--> statement-breakpoint
ALTER TABLE "modules" ADD CONSTRAINT "modules_org_id_course_id_seq_unique" UNIQUE("org_id","course_id","seq");--> statement-breakpoint
ALTER TABLE "space_links" ADD CONSTRAINT "space_links_org_id_space_id_seq_unique" UNIQUE("org_id","space_id","seq");--> statement-breakpoint
ALTER TABLE "space_topics" ADD CONSTRAINT "space_topics_org_id_space_id_seq_unique" UNIQUE("org_id","space_id","seq");--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_org_id_community_id_seq_unique" UNIQUE("org_id","community_id","seq");