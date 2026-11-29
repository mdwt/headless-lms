import { sql, type SQL } from "drizzle-orm";
import { parseSort } from "@headless-lms/core/schemas";
import type { ReadScope } from "@headless-lms/core/organizations";
import type {
  EntitlementOverviewRecord,
  EntitlementOverviewRepoQuery,
  Page,
} from "@headless-lms/core/reporting/admin";
import type { Entitlement } from "@headless-lms/core/types";
import type { DbExecutor } from "../client.js";
import { containsPattern } from "./contains.js";
import {
  listPage,
  orgUserRef,
  personColumns,
  personJoin,
  personOrder,
  personSearch,
  profileFrom,
  type PersonRow,
} from "./person.js";

const ou = orgUserRef("ou");

type GrantRecord = PersonRow & {
  org_id: string;
  id: string;
  org_user_id: string;
  bundle_id: string | null;
  content_id: string | null;
  status: Entitlement["status"];
  source: string;
  granted_at: Date | string;
  expires_at: Date | string | null;
  revoked_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  target_type: EntitlementOverviewRecord["target"]["type"];
  target_id: string;
  target_title: string;
};

const targetType = sql`case when b.id is not null then 'bundle' else ci.type::text end`;

function readableTarget(scope: ReadScope): SQL {
  const of = (type: keyof Omit<ReadScope, "bundle">) =>
    sql`when ${type} then ${scope[type].org} or e.content_id = any(${sql.param(scope[type].content)}::text[])`;
  return sql`case ${targetType}
    when 'bundle' then ${scope.bundle}
    ${of("course")} ${of("download")} ${of("community")} ${of("event")}
    else false end`;
}

function dateOrNull(value: Date | string | null): Date | null {
  return value === null ? null : new Date(value);
}

/** The org's grants, each with its holder and what it opens, searched by the
 *  holder's name or email and the title of what it opens, in one statement. */
export async function entitlementOverview(
  db: DbExecutor,
  orgId: string,
  query: EntitlementOverviewRepoQuery,
): Promise<Page<EntitlementOverviewRecord>> {
  const { field, direction } = parseSort(query.sort ?? "-grantedAt");
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.id`;
  const filters: SQL[] = [sql`e.org_id = ${orgId}`];
  if (query.status) {
    filters.push(sql`(case
      when e.status = 'revoked' then 'revoked'
      when e.expires_at is not null and e.expires_at <= now() then 'expired'
      else 'active' end) = any(${sql.param(query.status)}::text[])`);
  }
  if (query.source) {
    filters.push(sql`e.source = any(${sql.param(query.source)}::text[])`);
  }
  if (query.orgUserId) {
    filters.push(sql`e.org_user_id = ${query.orgUserId}`);
  }
  if (query.contentId) {
    filters.push(sql`e.content_id = ${query.contentId}`);
  }
  if (query.bundleId) {
    filters.push(sql`e.bundle_id = ${query.bundleId}`);
  }
  if (query.type) {
    filters.push(sql`ci.type = ${query.type}`);
  }
  const term = query.search?.trim();
  const people = personSearch(term, "admin");
  const titled = term
    ? sql`(listed.target_readable and listed.target_title ilike ${containsPattern(term)} escape '\\')`
    : undefined;
  const search = titled ? (people ? sql`(${people} or ${titled})` : titled) : undefined;
  const order = (() => {
    switch (field) {
      case "name":
      case "email":
        return personOrder(field, direction, id);
      case "title":
        return sql`case when listed.target_readable then lower(listed.target_title) end ${way} nulls last,
          case when listed.target_readable then listed.target_id end ${way} nulls last, ${id} ${way}`;
      case "status":
        return sql`listed.derived_status ${way}, ${id} ${way}`;
      case "expiresAt":
        return sql`listed.expires_at ${way}, ${id} ${way}`;
      case "source":
        return sql`listed.source ${way}, ${id} ${way}`;
      default:
        return sql`listed.granted_at ${way}, ${id} ${way}`;
    }
  })();
  const page = await listPage<GrantRecord>(db, {
    listed: sql`
      select e.org_id, e.id, e.org_user_id, e.bundle_id, e.content_id, e.status, e.source,
        e.granted_at, e.expires_at, e.revoked_at, e.created_at, e.updated_at,
        case
          when e.status = 'revoked' then 'revoked'
          when e.expires_at is not null and e.expires_at <= now() then 'expired'
          else 'active'
        end as derived_status,
        ${targetType} as target_type, coalesce(e.content_id, e.bundle_id) as target_id,
        coalesce(b.name, c.title, d.title, cm.title, ev.title, '') as target_title,
        ${readableTarget(query.readable)} as target_readable,
        ${personColumns(ou)}
      from entitlements e
      left join content_items ci on ci.org_id = e.org_id and ci.id = e.content_id
      left join courses c on c.org_id = ci.org_id and c.id = ci.id
      left join downloads d on d.org_id = ci.org_id and d.id = ci.id
      left join communities cm on cm.org_id = ci.org_id and cm.id = ci.id
      left join events ev on ev.org_id = ci.org_id and ev.id = ci.id
      left join bundles b on b.org_id = e.org_id and b.id = e.bundle_id
      join org_users ou on ou.org_id = e.org_id and ou.id = e.org_user_id
      ${personJoin(orgId, ou)}
      where ${sql.join(filters, sql` and `)} and (ci.id is not null or b.id is not null)`,
    where: search,
    order,
    page: query.page,
    pageSize: query.pageSize,
  });
  return {
    rows: page.rows.map((row) => ({
      orgId: row.org_id,
      id: row.id,
      orgUserId: row.org_user_id,
      bundleId: row.bundle_id,
      contentId: row.content_id,
      status: row.status,
      source: row.source,
      grantedAt: new Date(row.granted_at),
      expiresAt: dateOrNull(row.expires_at),
      revokedAt: dateOrNull(row.revoked_at),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      target: { type: row.target_type, id: row.target_id, title: row.target_title },
      profile: profileFrom(row.org_user_id, row),
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
