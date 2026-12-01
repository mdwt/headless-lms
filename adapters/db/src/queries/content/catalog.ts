import { sql, type SQL } from "drizzle-orm";
import type { FileUrls, SignedFileUrls } from "@headless-lms/core/assets";
import type { ContentListScope, ItemReadScope, ReadCover } from "@headless-lms/core/content";
import type {
  ContentListItem,
  ContentType,
  ListContentQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../repositories/contains.js";
import { holdsActiveGrant } from "../access.js";
import type { QueryDb } from "../db.js";
import { textArray } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted } from "../page.js";

export interface ContentQueryPorts {
  fileUrls: Pick<FileUrls, "publicImage">;
  signedUrls: SignedFileUrls;
}

export const CONTENT_SETTINGS = "content";

export function covers(reads: ReadCover, id: SQL): SQL {
  if (reads === "all") {
    return sql`true`;
  }
  return reads.length === 0 ? sql`false` : sql`${id} = any(${textArray(reads)})`;
}

export function opensByGrant(scope: ItemReadScope, item: SQL): SQL {
  return sql`(${item}.status = 'published' and ${holdsActiveGrant(
    sql`${scope.orgId}`,
    sql`${scope.viewerId}`,
    sql`${item}.id`,
  )})`;
}

export function seesItem(scope: ItemReadScope, item: SQL): SQL {
  return sql`(${covers(scope.reads, sql`${item}.id`)} or ${opensByGrant(scope, item)})`;
}

export function activityIsPublished(activity: SQL): SQL {
  return sql`((${activity}.settings -> 'published') is distinct from 'false'::jsonb)`;
}

export function percentOf(done: SQL, total: SQL): SQL {
  return sql`(case
    when ${total} = 0 then 0
    else round(least(${done}::numeric / ${total}, 1) * 100)
  end)::int`;
}

export function sortOf(sort: string | undefined, fallback: string): { key: string; way: SQL } {
  const chosen = sort ?? fallback;
  return {
    key: chosen.replace(/^-/, ""),
    way: chosen.startsWith("-") ? sql`desc` : sql`asc`,
  };
}

export async function thumbnailUrl(
  ports: ContentQueryPorts,
  item: {
    orgId: string;
    id: string;
    published: boolean;
    assetId: string | null;
    key: string | null;
  },
): Promise<string | null> {
  if (!item.assetId) {
    return null;
  }
  if (item.published) {
    return ports.fileUrls.publicImage(item.orgId, item.id, item.assetId);
  }
  return item.key ? ports.signedUrls.signed({ key: item.key }) : null;
}

type ContentRecord = Counted & ContentListItem;

const CONTENT_TABLES: Record<ContentType, SQL> = {
  course: sql`courses`,
  download: sql`downloads`,
  community: sql`communities`,
  event: sql`events`,
};

export async function listContent(
  db: QueryDb,
  query: ListContentQuery,
  scope: ContentListScope,
): Promise<Page<ContentListItem>> {
  const search = query.search?.trim();
  const parts = scope.types.map(
    ({ type, reads }) => sql`
      select t.id, ${type}::text as type, t.title, t.status::text as status
      from ${CONTENT_TABLES[type]} t
      where t.org_id = ${scope.orgId}
        and ${covers(reads, sql`t.id`)}
        ${query.ids ? sql`and t.id = any(${textArray(query.ids)})` : sql``}
        ${search ? sql`and ${contains(sql`t.title`, search)}` : sql``}`,
  );
  const way = query.sort === "-title" ? sql`desc` : sql`asc`;
  const result = await db.execute<ContentRecord>(sql`
    with matched as (${sql.join(parts, sql` union all `)}),
    paged as (
      select m.*,
        (row_number() over (order by lower(m.title) ${way}, m.id ${way}))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(query)}
    )
    select counted.total, paged.ordinal as position,
      paged.id, paged.type, paged.title, paged.status
    from (select count(*)::int as total from matched) counted
    left join paged on true
    order by paged.ordinal
  `);
  return toPage(result.rows, query, (row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    status: row.status,
  }));
}
