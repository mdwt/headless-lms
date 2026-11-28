/**
 * Client-side composition over the bare-model API. The contract serves each
 * table as its own resource (modules, activities, activity→asset links,
 * entitlement grants); anything shaped for display — trees, joins, derived
 * status, settings defaults — is assembled here, never server-side.
 */

import type {
  ActivityNode,
  ActivitySettings,
  Course,
  ContentType,
  CourseSettings,
  EntitlementGrant,
  EntitlementStatus,
  Module,
  ModuleTree,
} from "./types";

/** Compose the module→activity tree from the modules and the course outline. */
export function buildModuleTree(modules: Module[], activities: ActivityNode[]): ModuleTree[] {
  const nodesByModule = Map.groupBy(activities, (activity) => activity.moduleId);
  return modules.map((m) => ({ ...m, activities: nodesByModule.get(m.id) ?? [] }));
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
