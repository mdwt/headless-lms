import { sql, type SQL } from "drizzle-orm";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  SpaceMemberCounts,
  SpaceMemberDetail,
  SpaceMemberListItem,
  SpaceMemberSort,
  SpaceMemberSource,
  SpaceMemberStatus,
  SpaceMembersPage,
  SpaceMembersQuery,
} from "@headless-lms/core/types";
import {
  amongCommunityGrantHolders,
  holdsCommunityGrant,
  opensEverySpace,
  opensSpace,
  peopleStanding,
  viewerStanding,
} from "../access.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../../sql/values.js";
import { personCtes } from "../organizations/sql.js";
import { pagedSelect, toPage, type Counted } from "../page.js";
import {
  communityPerson,
  personMatches,
  toCommunityPerson,
  type CommunityPersonRecord,
} from "./community-person.js";
import type { EntitlementsQueryPorts } from "../entitlements.js";

type PlacementRecord = CommunityPersonRecord & {
  id: string;
  status: SpaceMemberStatus;
  source: SpaceMemberSource;
  created_at: Date | string;
  updated_at: Date | string;
};

type SpaceMemberRecord = Counted &
  SpaceMemberCounts &
  PlacementRecord & {
    found: boolean;
  };

function orderOf(sort: SpaceMemberSort | undefined): SQL {
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort?.replace(/^-/, "")) {
    case "updatedAt":
      return sql`m.updated_at ${direction}`;
    case "name":
      return sql`lower(m.display_name) ${direction} nulls last`;
    default:
      return sql`m.created_at ${direction}`;
  }
}

function seated(granted: SQL): SQL {
  return sql`(sm.status <> 'active' or ${granted})`;
}

function toSpaceMember(
  ports: EntitlementsQueryPorts,
  orgId: string,
  row: PlacementRecord,
): SpaceMemberListItem {
  return {
    id: row.id,
    ...toCommunityPerson(ports, orgId, row),
    status: row.status,
    source: row.source,
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

export async function listSpaceMembers(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  spaceId: string,
  query: SpaceMembersQuery,
  scope: CommunityScope,
): Promise<SpaceMembersPage> {
  const orgId = scope.orgId;
  const defaults = ports.roles.defaults;
  const org = sql`${orgId}`;
  const sees = sql`(
    ${viewerStanding(scope).at(sql`s.community_id`).moderates}
    or ${opensSpace(viewerStanding(scope), sql`s.id`)}
  )`;
  const search = query.search?.trim();
  const community = sql`(select sc.community_id from spaces sc where sc.org_id = ${orgId} and sc.id = ${spaceId})`;
  const result = await db.execute<SpaceMemberRecord>(sql`
    with ${personCtes(orgId)},
    viewer as (
      select exists (
        select 1 from spaces s
        where s.org_id = ${orgId}
          and s.id = ${spaceId}
          and ${sees}
      ) as found
    ),
    placement as (
      select sm.id, sm.status, sm.source, sm.created_at, sm.updated_at, cp.*
      from space_members sm
      cross join viewer v
      join lateral ${communityPerson(defaults, orgId, sql`sm.org_user_id`, community)} cp on true
      where sm.org_id = ${orgId}
        and sm.space_id = ${spaceId}
        and v.found
        and (${viewerStanding(scope).at(sql`sm.community_id`).moderates} or sm.status = 'active')
        and ${seated(amongCommunityGrantHolders(org, sql`sm.org_user_id`, community))}
        and not ${opensEverySpace(peopleStanding(defaults, org, sql`sm.org_user_id`), community)}
    ),
    searched as (
      select p.* from placement p
      ${search ? sql`where ${personMatches(sql`p`, search)}` : sql``}
    ),
    matched as (
      select s.* from searched s
      ${query.status ? sql`where s.status = ${query.status}` : sql``}
    ),
    ${pagedSelect({
      from: sql`matched`,
      orderBy: sql`${orderOf(query.sort)}, m.id`,
      request: query,
      counted: {
        requested: sql`(select (count(*) filter (where s.status = 'requested'))::int from searched s)`,
        invited: sql`(select (count(*) filter (where s.status = 'invited'))::int from searched s)`,
        active: sql`(select (count(*) filter (where s.status = 'active'))::int from searched s)`,
        revoked: sql`(select (count(*) filter (where s.status = 'revoked'))::int from searched s)`,
        found: sql`(select v.found from viewer v)`,
      },
      columns: sql`m.id, m.status, m.source, m.created_at, m.updated_at,
        m.org_user_id, m.first_name, m.last_name, m.display_name, m.headline, m.bio,
        m.image_asset_id, m.email, m.team, m.role_name`,
      joins: sql`left join matched m on m.id = paged.id`,
    })}
  `);
  const [first] = result.rows;
  if (!first?.found) {
    throw new NotFoundError("Space", spaceId);
  }
  return {
    ...toPage(result.rows, query, (row) => toSpaceMember(ports, orgId, row)),
    counts: {
      requested: first.requested,
      invited: first.invited,
      active: first.active,
      revoked: first.revoked,
    },
  };
}

export async function getSpaceMember(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  spaceId: string,
  orgUserId: string,
  scope: CommunityScope,
): Promise<SpaceMemberDetail> {
  const orgId = scope.orgId;
  const defaults = ports.roles.defaults;
  const viewer = sql`${scope.viewerId}`;
  const sees = sql`(
    ${viewerStanding(scope).at(sql`sm.community_id`).moderates}
    or sm.org_user_id = ${viewer}
    or (
      sm.status = 'active'
      and ${opensSpace(viewerStanding(scope), sql`sm.space_id`)}
    )
  )`;
  const result = await db.execute<PlacementRecord>(sql`
    with ${personCtes(orgId)}
    select sm.id, sm.status, sm.source, sm.created_at, sm.updated_at,
      cp.org_user_id, cp.first_name, cp.last_name, cp.display_name, cp.headline, cp.bio,
      cp.image_asset_id, cp.email, cp.team, cp.role_name
    from space_members sm
    join lateral ${communityPerson(defaults, orgId, sql`sm.org_user_id`, sql`sm.community_id`)} cp on true
    where sm.org_id = ${orgId}
      and sm.space_id = ${spaceId}
      and sm.org_user_id = ${orgUserId}
      and ${seated(holdsCommunityGrant(sql`${orgId}`, sql`sm.org_user_id`, sql`sm.community_id`))}
      and ${sees}
    limit 1
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Space member", orgUserId);
  }
  return toSpaceMember(ports, orgId, row);
}
