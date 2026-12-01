import { sql, type SQL } from "drizzle-orm";
import type { FileUrls } from "@headless-lms/core/assets";
import type { GrantScope, GrantsScope } from "@headless-lms/core/entitlements";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import type {
  EntitlementListItem,
  EntitlementSort,
  EntitlementTargetType,
  EntitlementsQuery,
  GrantStatus,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../repositories/contains.js";
import { grantStatus } from "../access.js";
import { contentTitleOf } from "../content-title.js";
import type { QueryDb } from "../db.js";
import { personCtes, textArray, toDate } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted } from "../page.js";

export interface EntitlementsQueryPorts {
  fileUrls: Pick<FileUrls, "publicImage">;
  roles: OrgRoleSet;
}

type GrantRecord = Counted & {
  org_id: string;
  id: string;
  org_user_id: string;
  bundle_id: string | null;
  content_id: string | null;
  status: GrantStatus;
  source: string;
  granted_at: Date | string;
  expires_at: Date | string | null;
  revoked_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  image_asset_id: string | null;
  target_type: EntitlementTargetType;
  target_title: string;
};

function orderOf(sort: EntitlementSort | undefined): SQL {
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort?.replace(/^-/, "")) {
    case "grantedAt":
      return sql`g.granted_at ${direction}`;
    case "expiresAt":
      return sql`g.expires_at ${direction}`;
    case "status":
      return sql`g.status ${direction}`;
    case "source":
      return sql`g.source ${direction}`;
    case "firstName":
      return sql`g.first_name ${direction} nulls last, g.last_name ${direction} nulls last, g.email ${direction} nulls last, g.granted_at ${direction}`;
    case "lastName":
      return sql`g.last_name ${direction} nulls last, g.first_name ${direction} nulls last, g.email ${direction} nulls last, g.granted_at ${direction}`;
    case "email":
      return sql`g.email ${direction} nulls last, g.granted_at ${direction}`;
    case "contentTitle":
      return sql`lower(g.target_title) ${direction}`;
    default:
      return sql`g.granted_at desc`;
  }
}

function conditionsOf(query: EntitlementsQuery): SQL[] {
  const conditions: SQL[] = [];
  const search = query.search?.trim();
  if (search) {
    conditions.push(sql`(
      ${contains(sql`g.first_name`, search)}
      or ${contains(sql`g.last_name`, search)}
      or ${contains(sql`g.full_name`, search)}
      or ${contains(sql`g.email`, search)}
      or ${contains(sql`g.target_title`, search)}
    )`);
  }
  if (query.status) {
    conditions.push(sql`g.status = ${query.status}`);
  }
  if (query.source) {
    conditions.push(sql`g.source = ${query.source}`);
  }
  if (query.orgUserId) {
    conditions.push(sql`g.org_user_id = ${query.orgUserId}`);
  }
  if (query.contentId) {
    conditions.push(sql`g.content_id = ${query.contentId}`);
  }
  if (query.bundleId) {
    conditions.push(sql`g.bundle_id = ${query.bundleId}`);
  }
  if (query.type) {
    conditions.push(sql`g.target_type = ${query.type}`);
  }
  if (query.expiresBefore) {
    conditions.push(sql`g.expires_at <= ${query.expiresBefore.toISOString()}::timestamptz`);
  }
  return conditions;
}

export async function listGrants(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  query: EntitlementsQuery,
  scope: GrantsScope,
): Promise<Page<EntitlementListItem>> {
  const orgId = scope.orgId;
  const isCourse = scope.course
    ? sql`exists (select 1 from courses lc where lc.org_id = ${orgId} and lc.id = ${scope.course})`
    : sql`false`;
  const conditions = conditionsOf(query);
  const result = await db.execute<GrantRecord>(sql`
    with ${personCtes(orgId)},
    viewer as (
      select ${scope.people ? sql`true` : isCourse} as sees_people,
        ${scope.everyGrant ? sql`true` : isCourse} as sees_grants
    ),
    grant_row as (
      select e.org_id, e.id, e.org_user_id, e.bundle_id, e.content_id,
        ${grantStatus(sql`e`)} as status,
        e.source, e.granted_at, e.expires_at, e.revoked_at, e.created_at, e.updated_at,
        case when v.sees_people then p.first_name end as first_name,
        case when v.sees_people then p.last_name end as last_name,
        case when v.sees_people then concat_ws(' ', p.first_name, p.last_name) end as full_name,
        case when v.sees_people then p.email end as email,
        case when v.sees_people then p.image_asset_id end as image_asset_id,
        coalesce(i.type, 'bundle') as target_type,
        coalesce(
          case
            when e.bundle_id is not null then b.name
            else ${contentTitleOf(sql`e.org_id`, sql`e.content_id`)}
          end,
          ''
        ) as target_title
      from entitlements e
      cross join viewer v
      left join person p on p.id = e.org_user_id
      left join content_items i on i.org_id = e.org_id and i.id = e.content_id
      left join bundles b on b.org_id = e.org_id and b.id = e.bundle_id
      where e.org_id = ${orgId}
        and v.sees_grants
        ${scope.everyGrant ? sql`` : sql`and e.content_id = ${scope.course}`}
    ),
    matched as (
      select g.* from grant_row g
      ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ),
    paged as (
      select g.id, (row_number() over (order by ${orderOf(query.sort)}, g.id))::int as ordinal
      from matched g
      order by ordinal
      ${pageBounds(query)}
    )
    select counted.total, paged.ordinal as position,
      m.org_id, m.id, m.org_user_id, m.bundle_id, m.content_id, m.status, m.source,
      m.granted_at, m.expires_at, m.revoked_at, m.created_at, m.updated_at,
      m.first_name, m.last_name, m.email, m.image_asset_id, m.target_type, m.target_title
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join matched m on m.id = paged.id
    order by paged.ordinal
  `);
  return toPage(result.rows, query, (row) => toGrant(ports, orgId, row));
}

function toGrant(
  ports: EntitlementsQueryPorts,
  orgId: string,
  row: Omit<GrantRecord, "total" | "position">,
): EntitlementListItem {
  return {
    orgId: row.org_id,
    id: row.id,
    orgUserId: row.org_user_id,
    bundleId: row.bundle_id,
    contentId: row.content_id,
    status: row.status,
    source: row.source,
    grantedAt: toDate(row.granted_at),
    expiresAt: toDate(row.expires_at),
    revokedAt: toDate(row.revoked_at),
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    image: row.image_asset_id
      ? ports.fileUrls.publicImage(orgId, row.org_user_id, row.image_asset_id)
      : null,
    target: {
      type: row.target_type,
      id: row.content_id ?? row.bundle_id ?? "",
      title: row.target_title,
    },
  };
}

function reaches(reach: { org: boolean; content: string[] }, contentId: SQL): SQL {
  if (reach.org) {
    return sql`true`;
  }
  return reach.content.length > 0
    ? sql`${contentId} = any(${textArray(reach.content)})`
    : sql`false`;
}

export async function getGrant(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  grantId: string,
  scope: GrantScope,
): Promise<EntitlementListItem> {
  const orgId = scope.orgId;
  const reached = sql`(
    (i.type = 'event' and ${reaches(scope.events, sql`e.content_id`)})
    or (i.type = 'course' and ${reaches(scope.courses, sql`e.content_id`)})
  )`;
  const own = sql`e.org_user_id = ${scope.viewerId}`;
  const seesPeople = scope.people ? sql`true` : sql`(${own} or ${reached})`;
  const result = await db.execute<Omit<GrantRecord, "total" | "position">>(sql`
    with ${personCtes(orgId)}
    select e.org_id, e.id, e.org_user_id, e.bundle_id, e.content_id,
      ${grantStatus(sql`e`)} as status,
      e.source, e.granted_at, e.expires_at, e.revoked_at, e.created_at, e.updated_at,
      case when ${seesPeople} then p.first_name end as first_name,
      case when ${seesPeople} then p.last_name end as last_name,
      case when ${seesPeople} then p.email end as email,
      case when ${seesPeople} then p.image_asset_id end as image_asset_id,
      coalesce(i.type, 'bundle') as target_type,
      coalesce(
        case
          when e.bundle_id is not null then b.name
          else ${contentTitleOf(sql`e.org_id`, sql`e.content_id`)}
        end,
        ''
      ) as target_title
    from entitlements e
    left join person p on p.id = e.org_user_id
    left join content_items i on i.org_id = e.org_id and i.id = e.content_id
    left join bundles b on b.org_id = e.org_id and b.id = e.bundle_id
    where e.org_id = ${orgId}
      and e.id = ${grantId}
      and (${scope.everyGrant ? sql`true` : sql`false`} or ${own} or ${reached})
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Entitlement", grantId);
  }
  return toGrant(ports, orgId, row);
}
