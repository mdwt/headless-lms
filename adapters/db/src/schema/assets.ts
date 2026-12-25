import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  bigint,
  boolean,
  integer,
  doublePrecision,
  date,
  timestamp,
  primaryKey,
  index,
} from "drizzle-orm/pg-core";
import type { Asset } from "@headless-lms/core/schemas";
import { genId } from "@headless-lms/core/shared/id";
import { organizations } from "./organizations.js";
import type { Expect, NoDrift } from "./drift.js";

export const assets = pgTable(
  "assets",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("asset")),
    key: text("key").notNull(),
    kind: text("kind", { enum: ["image", "video", "audio", "document"] }).notNull(),
    source: text("source", { enum: ["library", "member"] })
      .notNull()
      .default("library"),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull().default(0),
    status: text("status", { enum: ["pending", "processing", "ready", "failed"] })
      .notNull()
      .default("pending"),
    uploadedBy: text("uploaded_by").notNull(),
    contentId: text("content_id"),
    host: text("host").notNull().default("storage"),
    durationSeconds: doublePrecision("duration_seconds"),
    failureReason: text("failure_reason"),
    processingPercent: integer("processing_percent"),
    uploadExpiresAt: timestamp("upload_expires_at", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    memberUploadsIdx: index("assets_member_uploads_idx")
      .on(t.orgId, t.createdAt)
      .where(sql`${t.source} = 'member'`),
    videoRefreshIdx: index("assets_video_refresh_idx")
      .on(t.host, t.status, t.checkedAt)
      .where(sql`${t.host} <> 'storage' and ${t.status} in ('pending', 'processing')`),
    videoHostKeyIdx: index("assets_video_host_key_idx")
      .on(t.host, t.key)
      .where(sql`${t.host} <> 'storage'`),
  }),
);

export const assetUsageReports = pgTable(
  "asset_usage_reports",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    host: text("host").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    videos: integer("videos").notNull(),
    storedSeconds: doublePrecision("stored_seconds").notNull(),
    storedBytes: bigint("stored_bytes", { mode: "number" }).notNull(),
    providerDeliveredSeconds: doublePrecision("provider_delivered_seconds"),
    providerStoredSeconds: doublePrecision("provider_stored_seconds"),
    providerStoredBytes: bigint("provider_stored_bytes", { mode: "number" }),
    providerRead: boolean("provider_read").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.host, t.day] }),
  }),
);

type _AssetsDrift = Expect<NoDrift<typeof assets.$inferSelect, Asset>>;
