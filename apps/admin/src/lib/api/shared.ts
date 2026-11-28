/**
 * Isomorphic API helpers. `toQuery` lives here so the browser and the SSR
 * prefetch serialize queries **identically** — a divergent `toQuery` would make
 * the client's query key miss the server-hydrated cache and refetch.
 */

import type {
  ListApiKeysData,
  ListAppsData,
  ListAssetsData,
  ListAutomationRunsData,
  ListAutomationsData,
  ListBundlesData,
  ListCommentsData,
  ListCommunitiesData,
  ListConnectedAppsData,
  ListCommunityMembersData,
  ListCourseLearnersData,
  ListCoursesData,
  ListDownloadsData,
  ListEntitlementsData,
  ListEventAttendeesData,
  ListStudentsData,
  ListTeamData,
  ListWebhooksData,
} from "@headless-lms/sdk";

import type { ListParams } from "./types";

type SortKeys<D extends { query?: { sort?: string } }> = Exclude<
  NonNullable<NonNullable<D["query"]>["sort"]>,
  `-${string}`
>;

export const SORTS = {
  courses: ["title", "category", "status", "updatedAt"],
  downloads: ["title", "category", "status", "updatedAt"],
  communities: ["title", "status", "updatedAt"],
  bundles: ["name", "updatedAt"],
  assets: ["filename", "size", "createdAt"],
  students: ["name", "email", "joinedAt", "lastActivityAt", "avgProgress", "entitlementCount"],
  team: ["name", "email", "role", "status", "joinedAt"],
  entitlements: ["name", "email", "title", "status", "source", "grantedAt", "expiresAt"],
  comments: ["createdAt", "updatedAt", "status", "activityTitle"],
  learners: ["name", "grantedAt", "lastActivityAt", "progress"],
  communityMembers: ["name", "email"],
  attendees: ["name", "email", "grantedAt"],
  runs: ["startedAt", "finishedAt", "status"],
  apps: ["name", "domain"],
  webhooks: ["url", "events", "createdAt", "updatedAt"],
  automations: ["name", "trigger", "steps", "createdAt", "updatedAt"],
  apiKeys: ["name", "createdAt", "lastUsedAt", "expiresAt"],
  connectedApps: ["name", "connectedAt"],
} as const satisfies {
  courses: readonly SortKeys<ListCoursesData>[];
  downloads: readonly SortKeys<ListDownloadsData>[];
  communities: readonly SortKeys<ListCommunitiesData>[];
  bundles: readonly SortKeys<ListBundlesData>[];
  assets: readonly SortKeys<ListAssetsData>[];
  students: readonly SortKeys<ListStudentsData>[];
  team: readonly SortKeys<ListTeamData>[];
  entitlements: readonly SortKeys<ListEntitlementsData>[];
  comments: readonly SortKeys<ListCommentsData>[];
  learners: readonly SortKeys<ListCourseLearnersData>[];
  communityMembers: readonly SortKeys<ListCommunityMembersData>[];
  attendees: readonly SortKeys<ListEventAttendeesData>[];
  runs: readonly SortKeys<ListAutomationRunsData>[];
  apps: readonly SortKeys<ListAppsData>[];
  webhooks: readonly SortKeys<ListWebhooksData>[];
  automations: readonly SortKeys<ListAutomationsData>[];
  apiKeys: readonly SortKeys<ListApiKeysData>[];
  connectedApps: readonly SortKeys<ListConnectedAppsData>[];
};

/**
 * Map the dashboard table's params onto the SDK's typed query.
 *
 * Two intentional narrowings vs. the table's capabilities: the API takes a
 * single `sort` field (`-field` for desc), so only the primary sort column is
 * sent, and only when it is one of the list's sort keys. Every selected value
 * of a facet is sent as one comma-separated filter.
 */
export function sortOf<K extends string>(
  params: ListParams,
  sortKeys: readonly K[],
): K | `-${K}` | undefined {
  const sort = params.sort?.[0];
  const key = sortKeys.find((k) => k === sort?.id);
  if (!sort || !key) return undefined;
  return sort.desc ? `-${key}` : key;
}

export function toQuery(
  params: ListParams,
  facetKeys: readonly string[],
  sortKeys: readonly string[],
): Record<string, unknown> {
  const q: Record<string, unknown> = {
    page: params.page,
    pageSize: params.pageSize,
    search: params.search || undefined,
    sort: sortOf(params, sortKeys),
  };
  for (const key of facetKeys) {
    const values = params.filters?.[key];
    if (values?.length) q[key] = values.join(",");
  }
  return q;
}

export function oneOf(params: ListParams, key: string): string | undefined {
  const values = params.filters?.[key];
  return values?.length === 1 ? values[0] : undefined;
}
