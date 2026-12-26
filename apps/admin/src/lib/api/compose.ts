/** Small readings of what the API serves, shared by the dashboard screens. */

import type { AssetUrls } from "@headless-lms/editor";

import type { Activity, ActivitySettings, ContentType } from "./types";

export function activityAssetUrls(activity: Pick<Activity, "files">): AssetUrls {
  return Object.fromEntries(
    activity.files.map(({ assetId, status, url, delivery }) => [
      assetId,
      { status, url, delivery },
    ]),
  );
}

export function activityPublished(settings: Pick<ActivitySettings, "published">): boolean {
  return settings.published !== false;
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

export function draftGrantNotice(noun: string): string {
  return noun === "event"
    ? "This event is a draft. The person can open it once it is published."
    : `This ${noun} is a draft. The person will be told when it is published.`;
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
