import {
  pgTable,
  text,
  integer,
  jsonb,
  timestamp,
  primaryKey,
  foreignKey,
  unique,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type {
  Activity,
  ActivityAsset,
  Bundle,
  BundleItem,
  Community,
  ContentItem,
  Course,
  Download,
  DownloadAsset,
  Event,
  EventAsset,
  Module,
  Space,
  SpaceLink,
  SpaceTopic,
} from "@headless-lms/core/schemas";
import { genId } from "@headless-lms/core/shared/id";
import { organizations } from "./organizations.js";
import { assets } from "./assets.js";
import type { Expect, NoDrift } from "./drift.js";

// Bundles.
export const bundles = pgTable(
  "bundles",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    typeUq: unique().on(t.orgId, t.id, t.name),
  }),
);

// The content registry one row per piece of content, any
// type. this is so we can PK to content items of different types.
export const contentItems = pgTable(
  "content_items",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    type: text("type", { enum: ["course", "download", "community", "event"] }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    // FK target for type-pinned references from concrete content tables.
    typeUq: unique().on(t.orgId, t.id, t.type),
    // Widened per new content type.
    typeCk: check(
      "content_items_type_check",
      sql`${t.type} in ('course', 'download', 'community', 'event')`,
    ),
  }),
);

// The content registry one row per piece of content, any
// type. this is so we can PK to content items of different types.
export const bundleItems = pgTable(
  "bundle_items",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    bundleId: text("bundle_id").notNull(),
    contentId: text("content_id").notNull(),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.bundleId, t.contentId] }),
    contentItemFk: foreignKey({
      columns: [t.orgId, t.contentId],
      foreignColumns: [contentItems.orgId, contentItems.id],
    }).onDelete("cascade"),
    bundleFk: foreignKey({
      columns: [t.orgId, t.bundleId],
      foreignColumns: [bundles.orgId, bundles.id],
    }).onDelete("cascade"),
    contentIdx: index("bundle_items_content_idx").on(t.orgId, t.contentId),
  }),
);

export const courses = pgTable(
  "courses",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("course")),
    // Pinned to 'course' so the composite FK below cannot attach this row to a
    // registry row of another content type.
    type: text("type")
      .$type<Course["type"]>()
      .notNull()
      .generatedAlwaysAs(sql`'course'`),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["draft", "published"] })
      .notNull()
      .default("draft"),
    category: text("category").notNull().default(""),
    // Media-library asset rendered as the course's cover. Null = no cover.
    thumbnailAssetId: text("thumbnail_asset_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    slugUq: unique().on(t.orgId, t.slug),
    contentItemFk: foreignKey({
      columns: [t.orgId, t.id, t.type],
      foreignColumns: [contentItems.orgId, contentItems.id, contentItems.type],
    }).onDelete("cascade"),
    // Restrictive, like `activity_assets.assetFk` — the asset is owned by the
    // assets domain and must be unlinked before it can be deleted. MATCH SIMPLE
    // means the constraint is skipped entirely while the thumbnail is null.
    thumbnailAssetFk: foreignKey({
      columns: [t.orgId, t.thumbnailAssetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    thumbnailIdx: index("courses_thumbnail_idx").on(t.orgId, t.thumbnailAssetId),
  }),
);

export const modules = pgTable(
  "modules",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("module")),
    courseId: text("course_id").notNull(),
    title: text("title").notNull(),
    seq: integer("seq").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    // Modules are part of the course aggregate: deleting the course deletes them.
    courseFk: foreignKey({
      columns: [t.orgId, t.courseId],
      foreignColumns: [courses.orgId, courses.id],
    }).onDelete("cascade"),
    // FK target for the course-pinned reference from activities.
    courseUq: unique().on(t.orgId, t.id, t.courseId),
    seqUq: unique().on(t.orgId, t.courseId, t.seq),
  }),
);

// The leaf, directly in a module. Uniform content: seq + opaque settings blob.
export const activities = pgTable(
  "activities",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("activity")),
    moduleId: text("module_id").notNull(),
    // Denormalised from the module: the course an activity belongs to is asked
    // for far more often than its module (progress, discussion, entitlements),
    // and the FK below pins the pair, so it cannot disagree with the module.
    courseId: text("course_id").notNull(),
    seq: integer("seq").notNull(),
    // Opaque per-activity blob: title, type, body, completion rule — whatever the
    // content needs. Assets are the one thing kept out of the blob.
    settings: jsonb("settings").$type<Activity["settings"]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    // Course-pinned, like `courses.contentItemFk`: the module reference carries
    // `course_id`, so an activity whose stored course disagrees with its
    // module's is rejected by the database rather than silently rotting.
    moduleFk: foreignKey({
      columns: [t.orgId, t.moduleId, t.courseId],
      foreignColumns: [modules.orgId, modules.id, modules.courseId],
    }).onDelete("cascade"),
    seqUq: unique().on(t.orgId, t.moduleId, t.seq),
    courseIdx: index("activities_course_idx").on(t.orgId, t.courseId),
    publishedIdx: index("activities_published_course_idx")
      .on(t.orgId, t.courseId, t.id)
      .where(sql`(${t.settings} -> 'published') is distinct from 'false'::jsonb`),
  }),
);

// activity ↔ asset: many-to-many (an activity uses many assets; an asset can be
// reused by many activities). Assets owned by the assets domain, tracked here.
export const activityAssets = pgTable(
  "activity_assets",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("activityAsset")),
    activityId: text("activity_id").notNull(),
    assetId: text("asset_id").notNull(),
    seq: integer("seq").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    // The link cascades with its activity; the asset itself is owned by the
    // assets domain and survives (assetFk stays restrictive).
    activityFk: foreignKey({
      columns: [t.orgId, t.activityId],
      foreignColumns: [activities.orgId, activities.id],
    }).onDelete("cascade"),
    assetFk: foreignKey({
      columns: [t.orgId, t.assetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    activityAssetUq: unique().on(t.orgId, t.activityId, t.assetId),
    assetIdx: index("activity_assets_asset_idx").on(t.orgId, t.assetId),
  }),
);

// A download: an ordered set of media-library assets. Shares its PK with a
// registry row (same id) via the type-pinned composite FK, exactly like courses.
export const downloads = pgTable(
  "downloads",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("download")),
    // Pinned to 'download' so the composite FK below cannot attach this row to
    // a registry row of another content type.
    type: text("type")
      .$type<Download["type"]>()
      .notNull()
      .generatedAlwaysAs(sql`'download'`),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["draft", "published"] })
      .notNull()
      .default("draft"),
    category: text("category").notNull().default(""),
    thumbnailAssetId: text("thumbnail_asset_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    slugUq: unique().on(t.orgId, t.slug),
    contentItemFk: foreignKey({
      columns: [t.orgId, t.id, t.type],
      foreignColumns: [contentItems.orgId, contentItems.id, contentItems.type],
    }).onDelete("cascade"),
    // Restrictive: a thumbnail in use blocks deleting the asset.
    thumbnailFk: foreignKey({
      columns: [t.orgId, t.thumbnailAssetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    thumbnailIdx: index("downloads_thumbnail_idx").on(t.orgId, t.thumbnailAssetId),
  }),
);

// download ↔ asset: the ordered set. Mirrors activity_assets one level
// shallower — a download has no intermediate structure.
export const downloadAssets = pgTable(
  "download_assets",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("downloadAsset")),
    downloadId: text("download_id").notNull(),
    assetId: text("asset_id").notNull(),
    seq: integer("seq").notNull().default(0),
    // Author's label; null falls back to the asset's filename.
    displayName: text("display_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    // The link cascades with its download; the asset is owned by the assets
    // domain and survives (assetFk stays restrictive).
    downloadFk: foreignKey({
      columns: [t.orgId, t.downloadId],
      foreignColumns: [downloads.orgId, downloads.id],
    }).onDelete("cascade"),
    assetFk: foreignKey({
      columns: [t.orgId, t.assetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    // Lets delivery key on asset_id rather than the link row id.
    downloadAssetUq: unique().on(t.orgId, t.downloadId, t.assetId),
    seqUq: unique().on(t.orgId, t.downloadId, t.seq),
    assetIdx: index("download_assets_asset_idx").on(t.orgId, t.assetId),
  }),
);

export const events = pgTable(
  "events",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("contentEvent")),
    type: text("type")
      .$type<Event["type"]>()
      .notNull()
      .generatedAlwaysAs(sql`'event'`),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    thumbnailAssetId: text("thumbnail_asset_id"),
    status: text("status", { enum: ["draft", "published", "canceled"] })
      .notNull()
      .default("draft"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    timeZone: text("time_zone").notNull(),
    location: jsonb("location")
      .$type<Event["location"]>()
      .notNull()
      .default({ venue: null, online: null }),
    recording: jsonb("recording").$type<Event["recording"]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    contentItemFk: foreignKey({
      columns: [t.orgId, t.id, t.type],
      foreignColumns: [contentItems.orgId, contentItems.id, contentItems.type],
    }).onDelete("cascade"),
    thumbnailAssetFk: foreignKey({
      columns: [t.orgId, t.thumbnailAssetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    thumbnailIdx: index("events_thumbnail_idx").on(t.orgId, t.thumbnailAssetId),
    startsIdx: index("events_status_starts_idx").on(t.orgId, t.status, t.startsAt),
    timesCk: check("events_times_check", sql`${t.endsAt} > ${t.startsAt}`),
  }),
);

export const eventAssets = pgTable(
  "event_assets",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("eventAsset")),
    eventId: text("event_id").notNull(),
    assetId: text("asset_id").notNull(),
    seq: integer("seq").notNull().default(0),
    displayName: text("display_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    eventFk: foreignKey({
      columns: [t.orgId, t.eventId],
      foreignColumns: [events.orgId, events.id],
    }).onDelete("cascade"),
    assetFk: foreignKey({
      columns: [t.orgId, t.assetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    eventAssetUq: unique().on(t.orgId, t.eventId, t.assetId),
    seqUq: unique().on(t.orgId, t.eventId, t.seq),
    assetIdx: index("event_assets_asset_idx").on(t.orgId, t.assetId),
  }),
);

export const communities = pgTable(
  "communities",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("community")),
    type: text("type")
      .$type<Community["type"]>()
      .notNull()
      .generatedAlwaysAs(sql`'community'`),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["draft", "published"] })
      .notNull()
      .default("draft"),
    thumbnailAssetId: text("thumbnail_asset_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    slugUq: unique().on(t.orgId, t.slug),
    contentItemFk: foreignKey({
      columns: [t.orgId, t.id, t.type],
      foreignColumns: [contentItems.orgId, contentItems.id, contentItems.type],
    }).onDelete("cascade"),
    thumbnailAssetFk: foreignKey({
      columns: [t.orgId, t.thumbnailAssetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    thumbnailIdx: index("communities_thumbnail_idx").on(t.orgId, t.thumbnailAssetId),
  }),
);

export const spaces = pgTable(
  "spaces",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("space")),
    communityId: text("community_id").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    seq: integer("seq").notNull(),
    accessRule: text("access_rule", { enum: ["all_members", "by_request", "by_invite"] })
      .notNull()
      .default("all_members"),
    capacity: integer("capacity"),
    settings: jsonb("settings")
      .$type<Space["settings"]>()
      .notNull()
      .default({ comments: true, reactions: true, requireReview: false }),
    coverAssetId: text("cover_asset_id"),
    backgroundAssetId: text("background_asset_id"),
    iconAssetId: text("icon_asset_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    communityUq: unique().on(t.orgId, t.id, t.communityId),
    communityFk: foreignKey({
      columns: [t.orgId, t.communityId],
      foreignColumns: [communities.orgId, communities.id],
    }).onDelete("cascade"),
    capacityCk: check(
      "spaces_capacity_check",
      sql`${t.capacity} is null or ${t.accessRule} <> 'all_members'`,
    ),
    orderIdx: index("spaces_order_idx").on(t.orgId, t.communityId, t.seq),
    seqUq: unique().on(t.orgId, t.communityId, t.seq),
    coverAssetFk: foreignKey({
      columns: [t.orgId, t.coverAssetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    backgroundAssetFk: foreignKey({
      columns: [t.orgId, t.backgroundAssetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    iconAssetFk: foreignKey({
      columns: [t.orgId, t.iconAssetId],
      foreignColumns: [assets.orgId, assets.id],
    }),
    coverIdx: index("spaces_cover_idx").on(t.orgId, t.coverAssetId),
    backgroundIdx: index("spaces_background_idx").on(t.orgId, t.backgroundAssetId),
    iconIdx: index("spaces_icon_idx").on(t.orgId, t.iconAssetId),
  }),
);

export const spaceTopics = pgTable(
  "space_topics",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("topic")),
    spaceId: text("space_id").notNull(),
    name: text("name").notNull(),
    seq: integer("seq").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    nameUq: unique().on(t.orgId, t.spaceId, t.name),
    spaceUq: unique().on(t.orgId, t.spaceId, t.id),
    seqUq: unique().on(t.orgId, t.spaceId, t.seq),
    spaceFk: foreignKey({
      columns: [t.orgId, t.spaceId],
      foreignColumns: [spaces.orgId, spaces.id],
    }).onDelete("cascade"),
  }),
);

export const spaceLinks = pgTable(
  "space_links",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .$defaultFn(() => genId("spaceLink")),
    spaceId: text("space_id").notNull(),
    contentId: text("content_id").notNull(),
    seq: integer("seq").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.id] }),
    contentUq: unique().on(t.orgId, t.spaceId, t.contentId),
    seqUq: unique().on(t.orgId, t.spaceId, t.seq),
    spaceFk: foreignKey({
      columns: [t.orgId, t.spaceId],
      foreignColumns: [spaces.orgId, spaces.id],
    }).onDelete("cascade"),
    contentFk: foreignKey({
      columns: [t.orgId, t.contentId],
      foreignColumns: [contentItems.orgId, contentItems.id],
    }).onDelete("cascade"),
    contentIdx: index("space_links_content_idx").on(t.orgId, t.contentId),
  }),
);

type _BundlesDrift = Expect<NoDrift<typeof bundles.$inferSelect, Bundle>>;
type _BundleItemsDrift = Expect<NoDrift<typeof bundleItems.$inferSelect, BundleItem>>;
type _ContentItemsDrift = Expect<NoDrift<typeof contentItems.$inferSelect, ContentItem>>;
type _CoursesDrift = Expect<NoDrift<typeof courses.$inferSelect, Omit<Course, "settings">>>;
type _ModulesDrift = Expect<NoDrift<typeof modules.$inferSelect, Module>>;
type _ActivitiesDrift = Expect<NoDrift<typeof activities.$inferSelect, Activity>>;
type _ActivityAssetsDrift = Expect<NoDrift<typeof activityAssets.$inferSelect, ActivityAsset>>;
type _DownloadsDrift = Expect<NoDrift<typeof downloads.$inferSelect, Download>>;
type _DownloadAssetsDrift = Expect<NoDrift<typeof downloadAssets.$inferSelect, DownloadAsset>>;
type _EventsDrift = Expect<NoDrift<typeof events.$inferSelect, Omit<Event, "settings">>>;
type _EventAssetsDrift = Expect<NoDrift<typeof eventAssets.$inferSelect, EventAsset>>;
type _CommunitiesDrift = Expect<
  NoDrift<typeof communities.$inferSelect, Omit<Community, "settings">>
>;
type _SpacesDrift = Expect<NoDrift<typeof spaces.$inferSelect, Space>>;
type _SpaceTopicsDrift = Expect<NoDrift<typeof spaceTopics.$inferSelect, SpaceTopic>>;
type _SpaceLinksDrift = Expect<NoDrift<typeof spaceLinks.$inferSelect, SpaceLink>>;
