import { sql, type SQL } from "drizzle-orm";
import type { ContentListScope, ReadScope } from "@headless-lms/core/content";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  ContentListItem,
  ContentType,
  ListContentQuery,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../sql/contains.js";
import { communityMember, covers, holdsActiveGrant, viewerStanding } from "../access.js";
import type { QueryDb } from "../db.js";
import { textArray } from "../../sql/values.js";
import { pagedSelect, toPage, type Counted } from "../page.js";

export function opensByGrant(scope: QueryScope, item: SQL): SQL {
  return sql`(${item}.status = 'published' and ${holdsActiveGrant(
    sql`${scope.orgId}`,
    sql`${scope.viewerId}`,
    sql`${item}.id`,
  )})`;
}

export function seesItem(scope: ReadScope, item: SQL): SQL {
  return sql`(${covers(scope.reads, sql`${item}.id`)} or ${opensByGrant(scope, item)})`;
}

export function sortOf(sort: string | undefined, fallback: string): { key: string; way: SQL } {
  const chosen = sort ?? fallback;
  return {
    key: chosen.replace(/^-/, ""),
    way: chosen.startsWith("-") ? sql`desc` : sql`asc`,
  };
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
        and ${
          type === "community"
            ? communityMember(viewerStanding(scope), sql`t.id`)
            : covers(reads, sql`t.id`)
        }
        ${query.ids ? sql`and t.id = any(${textArray(query.ids)})` : sql``}
        ${search ? sql`and ${contains(sql`t.title`, search)}` : sql``}`,
  );
  const way = query.sort === "-title" ? sql`desc` : sql`asc`;
  const result = await db.execute<ContentRecord>(sql`
    with matched as (${sql.join(parts, sql` union all `)}),
    ${pagedSelect({
      from: sql`matched`,
      key: sql`m.*`,
      orderBy: sql`lower(m.title) ${way}, m.id ${way}`,
      request: query,
      columns: sql`paged.id, paged.type, paged.title, paged.status`,
    })}
  `);
  return toPage(result.rows, query, (row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    status: row.status,
  }));
}
