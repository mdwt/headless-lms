import { sql, type SQL } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  BundleContent,
  BundleDetail,
  BundleListItem,
  ListBundlesQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../repositories/contains.js";
import { contentTitleOf } from "../content-title.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "../page.js";
import { sortOf } from "./catalog.js";

type BundleRecord = Counted & {
  org_id: string;
  id: string;
  name: string;
  created_at: Date | string;
  updated_at: Date | string;
  items: BundleContent[];
};

const SORTS: Record<string, SQL> = {
  name: sql`lower(m.name)`,
  createdAt: sql`m.created_at`,
  updatedAt: sql`m.updated_at`,
};

interface BundleFilter extends Omit<ListBundlesQuery, "page" | "pageSize"> {
  id?: string;
}

async function readBundles(
  db: QueryDb,
  scope: QueryScope,
  filter: BundleFilter,
  request: PageRequest,
): Promise<Page<BundleListItem>> {
  const { key, way } = sortOf(filter.sort, "-createdAt");
  const search = filter.search?.trim();
  const result = await db.execute<BundleRecord>(sql`
    with matched as (
      select b.*
      from bundles b
      where b.org_id = ${scope.orgId}
        ${filter.id === undefined ? sql`` : sql`and b.id = ${filter.id}`}
        ${search ? sql`and ${contains(sql`b.name`, search)}` : sql``}
    ),
    paged as (
      select m.id,
        (row_number() over (order by ${SORTS[key] ?? sql`m.created_at`} ${way}, m.id))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, paged.ordinal as position,
      b.org_id, b.id, b.name, b.created_at, b.updated_at,
      coalesce(held.items, '[]'::json) as items
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join matched b on b.id = paged.id
    left join lateral (
      select json_agg(json_build_object(
          'contentId', bi.content_id,
          'type', ci.type,
          'title', coalesce(${contentTitleOf(sql`bi.org_id`, sql`bi.content_id`)}, ''))
        order by bi.created_at, bi.content_id) as items
      from bundle_items bi
      join content_items ci on ci.org_id = bi.org_id and ci.id = bi.content_id
      where bi.org_id = b.org_id and bi.bundle_id = b.id
    ) held on true
    order by paged.ordinal
  `);
  return toPage(result.rows, request, (row) => ({
    orgId: row.org_id,
    id: row.id,
    name: row.name,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    items: row.items,
  }));
}

export function listBundles(
  db: QueryDb,
  query: ListBundlesQuery,
  scope: QueryScope,
): Promise<Page<BundleListItem>> {
  const { page, pageSize, ...filter } = query;
  return readBundles(db, scope, filter, { page, pageSize });
}

export async function getBundle(
  db: QueryDb,
  bundleId: string,
  scope: QueryScope,
): Promise<BundleDetail> {
  const found = await readBundles(db, scope, { id: bundleId }, { page: 1, pageSize: 1 });
  const [bundle] = found.rows;
  if (!bundle) {
    throw new NotFoundError("Bundle", bundleId);
  }
  return bundle;
}
