/**
 * Isomorphic API helpers. `toQuery` lives here so the browser and the SSR
 * prefetch serialize queries **identically** — a divergent `toQuery` would make
 * the client's query key miss the server-hydrated cache and refetch.
 */

import type { ListAssetsData } from "@headless-lms/sdk";

import type { ListParams } from "./types";

/**
 * Map the dashboard table's params onto the SDK's typed query.
 *
 * Two intentional narrowings vs. the table's capabilities: the API takes a
 * single `sort` field (`-field` for desc), so only the primary sort column is
 * sent; and faceted filters are single-valued server-side, so the first
 * selected value per facet is applied.
 */
export function toQuery(params: ListParams, facetKeys: readonly string[]): Record<string, unknown> {
  const sort = params.sort?.[0];
  const q: Record<string, unknown> = {
    page: params.page,
    pageSize: params.pageSize,
    search: params.search || undefined,
    sort: sort ? `${sort.desc ? "-" : ""}${sort.id}` : undefined,
  };
  for (const key of facetKeys) {
    const values = params.filters?.[key];
    if (values?.length) q[key] = values[0];
  }
  return q;
}

const ASSET_SORTS = ["filename", "size", "createdAt"] as const;
const ASSET_KINDS = ["image", "video", "audio", "document"] as const;

export type AssetsQuery = NonNullable<ListAssetsData["query"]>;

/** The asset list's query: only the sort keys and media classes the API names are sent. */
export function assetsQuery(params: ListParams): AssetsQuery {
  const sort = params.sort?.[0];
  const key = sort ? ASSET_SORTS.find((known) => known === sort.id) : undefined;
  const kind = params.filters?.kind?.[0];
  return {
    page: params.page,
    pageSize: params.pageSize,
    search: params.search || undefined,
    sort: key && sort ? (sort.desc ? `-${key}` : key) : undefined,
    kind: ASSET_KINDS.find((known) => known === kind),
  };
}
