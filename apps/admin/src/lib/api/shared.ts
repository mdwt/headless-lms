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
 * The API takes a single `sort` field (`-field` for desc), so only the primary
 * sort column is sent. Every selected value of a facet is sent.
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
    if (values?.length) q[key] = values;
  }
  return q;
}

const ASSET_SORTS = ["filename", "size", "createdAt"] as const;
const ASSET_KINDS = ["image", "video", "audio", "document"] as const;

export type AssetsQuery = NonNullable<ListAssetsData["query"]>;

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

const EXPIRING_SOON = "soon";
const EXPIRING_SOON_DAYS = 14;

export function knownValues<Value extends string>(
  params: ListParams,
  key: string,
  known: readonly Value[],
): Value[] | undefined {
  const values = (params.filters?.[key] ?? []).flatMap((value) =>
    known.filter((candidate) => candidate === value),
  );
  return values.length ? values : undefined;
}

export function entitlementsQuery(params: ListParams, now: number): Record<string, unknown> {
  const query = toQuery(params, ["status", "source"]);
  const soon = params.filters?.expiresAt?.includes(EXPIRING_SOON) ?? false;
  return {
    ...query,
    status: query.status ?? (soon ? ["active"] : undefined),
    expiresBefore: soon ? new Date(now + EXPIRING_SOON_DAYS * 86_400_000).toISOString() : undefined,
  };
}

export function reinstatedExpiry(expiresAt: string | null, now: number): string | null {
  return expiresAt && Date.parse(expiresAt) > now ? expiresAt : null;
}
