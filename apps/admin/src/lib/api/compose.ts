/** Small readings of what the API serves, shared by the dashboard screens. */

import type {
  Activity,
  ActivitySettings,
  Course,
  ContentType,
  CourseSettings,
  EntitlementGrant,
  EntitlementStatus,
} from "./types";

/** The URL of each file an activity links, keyed by asset id, as the editor and renderer take them. */
export function activityAssetUrls(activity: Pick<Activity, "files">): Record<string, string> {
  return Object.fromEntries(activity.files.map((file) => [file.assetId, file.url]));
}

/** A course's settings — served complete, defaults filled server-side. */
export function courseSettingsOf(course: Course): CourseSettings {
  return course.settings;
}

export function activityPublished(settings: Pick<ActivitySettings, "published">): boolean {
  return settings.published !== false;
}

/** active|expired|revoked — revoked wins; an elapsed expiry reads as expired. */
export function entitlementStatusOf(grant: EntitlementGrant): EntitlementStatus {
  if (grant.status === "revoked") return "revoked";
  if (grant.expiresAt && new Date(grant.expiresAt).getTime() <= Date.now()) return "expired";
  return "active";
}

const CONTENT_TYPE_BY_PREFIX: Record<string, ContentType> = {
  crs: "course",
  dwn: "download",
  cmy: "community",
  evn: "event",
};

/** A content id's type, read off its id prefix (`crs_`, `dwn_`, `cmy_`). */
export function contentTypeOf(contentId: string): ContentType | null {
  const prefix = contentId.slice(0, contentId.indexOf("_"));
  return CONTENT_TYPE_BY_PREFIX[prefix] ?? null;
}

export function grantTargetValue(target: { id: string; type: ContentType | "bundle" }): string {
  return `${target.type}:${target.id}`;
}

export function grantTargetOf(value: string): {
  contentId: string | null;
  bundleId: string | null;
} {
  const split = value.indexOf(":");
  const id = value.slice(split + 1);
  return value.slice(0, split) === "bundle"
    ? { contentId: null, bundleId: id }
    : { contentId: id, bundleId: null };
}
