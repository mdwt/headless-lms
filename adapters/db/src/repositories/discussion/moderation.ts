import { sql, type SQL } from "drizzle-orm";
import type { ModerationItemRef, ModerationItemsScope } from "@headless-lms/core/discussion";
import type { ModerationItemKind, Page } from "@headless-lms/core/types";
import type { DbExecutor } from "../../client.js";
import { containsPattern } from "../contains.js";
import { idsParam } from "../people-order.js";

interface ItemRow extends Record<string, unknown> {
  kind: ModerationItemKind;
  id: string;
  space_id: string | null;
  post_id: string | null;
  at: Date | string;
}

function refOf(row: ItemRow): ModerationItemRef {
  const createdAt = new Date(row.at);
  if (row.kind === "flagged_message") {
    return { kind: row.kind, id: row.id, spaceId: null, createdAt };
  }
  if (row.kind === "flagged_comment") {
    return {
      kind: row.kind,
      id: row.id,
      spaceId: row.space_id!,
      postId: row.post_id!,
      createdAt,
    };
  }
  return { kind: row.kind, id: row.id, spaceId: row.space_id!, createdAt };
}

export async function listModerationItems(
  db: DbExecutor,
  orgId: string,
  query: ModerationItemsScope,
): Promise<Page<ModerationItemRef>> {
  const parts = itemQueries(orgId, query);
  if (parts.length === 0) {
    return { rows: [], total: 0, page: query.page, pageSize: query.pageSize };
  }
  const items = sql.join(parts, sql` union all `);
  const direction = query.direction === "desc" ? sql`desc` : sql`asc`;
  const [rows, counted] = await Promise.all([
    db.execute<ItemRow>(sql`
      select kind, id, space_id, post_id, at from (${items}) items
      order by at ${direction}, id ${direction}, kind ${direction}
      limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}
    `),
    db.execute<{ total: number }>(sql`select cast(count(*) as int) as total from (${items}) items`),
  ]);
  return {
    rows: rows.rows.map(refOf),
    total: Number(counted.rows[0]?.total ?? 0),
    page: query.page,
    pageSize: query.pageSize,
  };
}

function itemQueries(orgId: string, query: ModerationItemsScope): SQL[] {
  const wants = (kind: ModerationItemKind) => query.kind === undefined || query.kind === kind;
  const pattern = query.search ? containsPattern(query.search) : null;
  const matches = (...columns: SQL[]) =>
    pattern
      ? sql`and (${sql.join(
          columns.map((column) => sql`${column} ilike ${pattern} escape '\\'`),
          sql` or `,
        )})`
      : sql``;
  const spaces = idsParam(query.spaceIds);
  const parts: SQL[] = [];
  if (query.spaceIds.length > 0 && wants("pending_post")) {
    parts.push(sql`
      select 'pending_post' as kind, p.id, p.space_id, cast(null as text) as post_id, p.created_at as at
      from posts p
      where p.org_id = ${orgId} and p.space_id = any(${spaces}) and p.status = 'pending'
        ${matches(sql`p.title`, sql`p.body`)}
    `);
  }
  if (query.spaceIds.length > 0 && wants("flagged_post")) {
    parts.push(sql`
      select 'flagged_post' as kind, p.id, p.space_id, cast(null as text) as post_id, min(f.created_at) as at
      from post_flags f
      join posts p on p.org_id = f.org_id and p.id = f.post_id
      where f.org_id = ${orgId} and f.resolved_at is null and p.space_id = any(${spaces})
        ${matches(sql`p.title`, sql`p.body`)}
      group by p.id, p.space_id
    `);
  }
  if (query.spaceIds.length > 0 && wants("flagged_comment")) {
    parts.push(sql`
      select 'flagged_comment' as kind, c.id, p.space_id, p.id as post_id, min(f.created_at) as at
      from comment_flags f
      join comments c on c.org_id = f.org_id and c.id = f.comment_id
      join posts p on p.org_id = c.org_id and p.id = c.post_id
      where f.org_id = ${orgId} and f.resolved_at is null and p.space_id = any(${spaces})
        ${matches(sql`c.body`)}
      group by c.id, p.space_id, p.id
    `);
  }
  if (query.messages && wants("flagged_message")) {
    parts.push(sql`
      select 'flagged_message' as kind, m.id, cast(null as text) as space_id, cast(null as text) as post_id, min(f.created_at) as at
      from message_flags f
      join messages m on m.org_id = f.org_id and m.id = f.message_id
      where f.org_id = ${orgId} and f.community_id = ${query.communityId}
        and f.resolved_at is null and m.community_id = ${query.communityId}
        ${matches(sql`m.body`)}
      group by m.id
    `);
  }
  return parts;
}
