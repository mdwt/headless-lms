import { sql, type SQL } from "drizzle-orm";
import type {
  EntitlementScope,
  EntitlementsScope,
  ItemPeople,
} from "@headless-lms/core/entitlements";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  EntitlementDetail,
  EntitlementListItem,
  EntitlementSort,
  EntitlementTargetType,
  EntitlementsQuery,
  GrantStatus,
  Page,
} from "@headless-lms/core/types";
import { contains } from "../../sql/contains.js";
import { covers, grantStatus, viewerStanding } from "../access.js";
import { contentTitleOf } from "../content-title.js";
import type { QueryDb } from "../db.js";
import type { EntitlementsQueryPorts } from "../entitlements.js";
import { personCtes } from "../organizations/sql.js";
import { textArray, toDate } from "../../sql/values.js";
import { pagedSelect, toPage, type Counted } from "../page.js";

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
      return sql`m.granted_at ${direction}`;
    case "expiresAt":
      return sql`m.expires_at ${direction}`;
    case "status":
      return sql`m.status ${direction}`;
    case "source":
      return sql`m.source ${direction}`;
    case "firstName":
      return sql`m.first_name ${direction} nulls last, m.last_name ${direction} nulls last, m.email ${direction} nulls last, m.granted_at ${direction}`;
    case "lastName":
      return sql`m.last_name ${direction} nulls last, m.first_name ${direction} nulls last, m.email ${direction} nulls last, m.granted_at ${direction}`;
    case "email":
      return sql`m.email ${direction} nulls last, m.granted_at ${direction}`;
    case "contentTitle":
      return sql`lower(m.target_title) ${direction}`;
    default:
      return sql`m.granted_at desc`;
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
  if (query.status?.length) {
    conditions.push(sql`g.status = any(${textArray(query.status)})`);
  }
  if (query.source?.length) {
    conditions.push(sql`g.source = any(${textArray(query.source)})`);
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

export function itemPeopleFound(scope: CommunityScope, item: ItemPeople): SQL {
  return sql`exists (
    select 1 from content_items fi
    where fi.org_id = ${scope.orgId}
      and fi.id = ${item.id}
      and fi.type = any(${textArray(item.types)})
      and (fi.type <> 'community' or ${viewerStanding(scope).at(sql`fi.id`).moderates})
  )`;
}

export async function listEntitlements(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  query: EntitlementsQuery,
  scope: EntitlementsScope,
): Promise<Page<EntitlementListItem>> {
  const orgId = scope.orgId;
  const item = scope.item;
  const found = item ? itemPeopleFound(scope, item) : sql`true`;
  const conditions = conditionsOf(query);
  const result = await db.execute<GrantRecord & { found: boolean }>(sql`
    with ${personCtes(orgId)},
    grant_row as (
      select e.org_id, e.id, e.org_user_id, e.bundle_id, e.content_id,
        ${grantStatus(sql`e`)} as status,
        e.source, e.granted_at, e.expires_at, e.revoked_at, e.created_at, e.updated_at,
        p.first_name, p.last_name,
        concat_ws(' ', p.first_name, p.last_name) as full_name,
        p.email, p.image_asset_id,
        coalesce(i.type, 'bundle') as target_type,
        coalesce(
          case
            when e.bundle_id is not null then b.name
            else coalesce(tc.title, td.title, tm.title, te.title)
          end,
          ''
        ) as target_title
      from entitlements e
      left join person p on p.id = e.org_user_id
      left join content_items i on i.org_id = e.org_id and i.id = e.content_id
      left join bundles b on b.org_id = e.org_id and b.id = e.bundle_id
      left join courses tc on tc.org_id = e.org_id and tc.id = e.content_id
      left join downloads td on td.org_id = e.org_id and td.id = e.content_id
      left join communities tm on tm.org_id = e.org_id and tm.id = e.content_id
      left join events te on te.org_id = e.org_id and te.id = e.content_id
      where e.org_id = ${orgId}
        ${item ? sql`and e.content_id = ${item.id} and i.type = any(${textArray(item.types)})` : sql``}
    ),
    matched as (
      select g.* from grant_row g
      ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ),
    ${pagedSelect({
      from: sql`matched`,
      orderBy: sql`${orderOf(query.sort)}, m.id`,
      request: query,
      counted: { found },
      columns: sql`m.org_id, m.id, m.org_user_id, m.bundle_id, m.content_id, m.status, m.source,
        m.granted_at, m.expires_at, m.revoked_at, m.created_at, m.updated_at,
        m.first_name, m.last_name, m.email, m.image_asset_id, m.target_type, m.target_title`,
      joins: sql`left join matched m on m.id = paged.id`,
    })}
  `);
  if (item && !result.rows[0]?.found) {
    throw new NotFoundError("Content", item.id);
  }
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

export async function getEntitlement(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  grantId: string,
  scope: EntitlementScope,
): Promise<EntitlementDetail> {
  const orgId = scope.orgId;
  const reached = sql`(
    (i.type = 'course' and ${covers(scope.items.course, sql`e.content_id`)})
    or (i.type = 'event' and ${covers(scope.items.event, sql`e.content_id`)})
    or (i.type = 'community' and ${viewerStanding(scope).at(sql`e.content_id`).moderates})
  )`;
  const own = sql`e.org_user_id = ${scope.viewerId}`;
  const result = await db.execute<Omit<GrantRecord, "total" | "position">>(sql`
    with ${personCtes(orgId)}
    select e.org_id, e.id, e.org_user_id, e.bundle_id, e.content_id,
      ${grantStatus(sql`e`)} as status,
      e.source, e.granted_at, e.expires_at, e.revoked_at, e.created_at, e.updated_at,
      p.first_name, p.last_name, p.email, p.image_asset_id,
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
