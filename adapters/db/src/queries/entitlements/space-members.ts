import { sql, type SQL } from "drizzle-orm";
import type { CommunityPeopleScope } from "@headless-lms/core/entitlements";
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
import { holdsCommunityGrant, opensEverySpace, opensSpaceWith } from "../access.js";
import type { QueryDb } from "../db.js";
import { standingOf } from "../reach.js";
import { personCtes, toDate } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted } from "../page.js";
import {
  communityPerson,
  personMatches,
  toCommunityPerson,
  type CommunityPersonRecord,
} from "./community-person.js";
import type { EntitlementsQueryPorts } from "./grants.js";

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

function seated(org: SQL): SQL {
  return sql`(sm.status <> 'active' or ${holdsCommunityGrant(org, sql`sm.org_user_id`, sql`sm.community_id`)})`;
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
  communityId: string,
  spaceId: string,
  query: SpaceMembersQuery,
  scope: CommunityPeopleScope,
): Promise<SpaceMembersPage> {
  const orgId = scope.orgId;
  const defaults = ports.roles.defaults;
  const org = sql`${orgId}`;
  const sees = sql`(
    ${standingOf(scope, scope)(sql`s.community_id`).moderates}
    or ${opensSpaceWith(standingOf(scope, scope), org, sql`${scope.viewerId}`, sql`s.id`)}
  )`;
  const search = query.search?.trim();
  const result = await db.execute<SpaceMemberRecord>(sql`
    with ${personCtes(orgId)},
    viewer as (
      select exists (
        select 1 from spaces s
        where s.org_id = ${orgId}
          and s.id = ${spaceId}
          and s.community_id = ${communityId}
          and ${sees}
      ) as found
    ),
    placement as (
      select sm.id, sm.status, sm.source, sm.created_at, sm.updated_at, cp.*
      from space_members sm
      cross join viewer v
      join lateral ${communityPerson(defaults, orgId, sql`sm.org_user_id`, sql`sm.community_id`, scope.people)} cp on true
      where sm.org_id = ${orgId}
        and sm.space_id = ${spaceId}
        and sm.community_id = ${communityId}
        and v.found
        and (${standingOf(scope, scope)(sql`sm.community_id`).moderates} or sm.status = 'active')
        and ${seated(org)}
        and not ${opensEverySpace(defaults, org, sql`sm.org_user_id`, sql`sm.community_id`)}
    ),
    searched as (
      select p.* from placement p
      ${search ? sql`where ${personMatches(sql`p`, search)}` : sql``}
    ),
    matched as (
      select s.* from searched s
      ${query.status ? sql`where s.status = ${query.status}` : sql``}
    ),
    paged as (
      select m.id, (row_number() over (order by ${orderOf(query.sort)}, m.id))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(query)}
    )
    select counted.total, counts.requested, counts.invited, counts.active, counts.revoked,
      v.found, paged.ordinal as position,
      m.id, m.status, m.source, m.created_at, m.updated_at,
      m.org_user_id, m.first_name, m.last_name, m.display_name, m.headline, m.bio,
      m.image_asset_id, m.email, m.team, m.role_name
    from (select count(*)::int as total from matched) counted
    cross join (
      select (count(*) filter (where s.status = 'requested'))::int as requested,
        (count(*) filter (where s.status = 'invited'))::int as invited,
        (count(*) filter (where s.status = 'active'))::int as active,
        (count(*) filter (where s.status = 'revoked'))::int as revoked
      from searched s
    ) counts
    cross join viewer v
    left join paged on true
    left join matched m on m.id = paged.id
    order by paged.ordinal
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
  communityId: string,
  spaceId: string,
  orgUserId: string,
  scope: CommunityPeopleScope,
): Promise<SpaceMemberDetail> {
  const orgId = scope.orgId;
  const defaults = ports.roles.defaults;
  const viewer = sql`${scope.viewerId}`;
  const sees = sql`(
    ${standingOf(scope, scope)(sql`sm.community_id`).moderates}
    or sm.org_user_id = ${viewer}
    or (
      sm.status = 'active'
      and ${opensSpaceWith(standingOf(scope, scope), sql`${orgId}`, viewer, sql`sm.space_id`)}
    )
  )`;
  const result = await db.execute<PlacementRecord>(sql`
    with ${personCtes(orgId)}
    select sm.id, sm.status, sm.source, sm.created_at, sm.updated_at,
      cp.org_user_id, cp.first_name, cp.last_name, cp.display_name, cp.headline, cp.bio,
      cp.image_asset_id, cp.email, cp.team, cp.role_name
    from space_members sm
    join lateral ${communityPerson(defaults, orgId, sql`sm.org_user_id`, sql`sm.community_id`, scope.people)} cp on true
    where sm.org_id = ${orgId}
      and sm.space_id = ${spaceId}
      and sm.community_id = ${communityId}
      and sm.org_user_id = ${orgUserId}
      and ${seated(sql`${orgId}`)}
      and ${sees}
    limit 1
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Space member", orgUserId);
  }
  return toSpaceMember(ports, orgId, row);
}
