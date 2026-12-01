import { sql, type SQL } from "drizzle-orm";
import type { CommunityPeopleScope } from "@headless-lms/core/entitlements";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  CommunityMemberListItem,
  CommunityMemberSort,
  CommunityMembersQuery,
  Page,
} from "@headless-lms/core/types";
import { communityMember, communityMemberWith, opensEverySpace } from "../access.js";
import type { QueryDb } from "../db.js";
import { covers, standingOf } from "../reach.js";
import { personCtes, textArray } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted } from "../page.js";
import {
  communityPerson,
  personMatches,
  toCommunityPerson,
  type CommunityPersonRecord,
} from "./community-person.js";
import type { EntitlementsQueryPorts } from "./grants.js";

type CommunityMemberRecord = Counted &
  CommunityPersonRecord & {
    found: boolean;
    opens_every_space: boolean;
  };

function orderOf(sort: CommunityMemberSort | undefined): SQL {
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  switch (sort?.replace(/^-/, "")) {
    case "firstName":
      return sql`lower(m.first_name) ${direction} nulls last, lower(m.last_name) ${direction} nulls last`;
    case "lastName":
      return sql`lower(m.last_name) ${direction} nulls last, lower(m.first_name) ${direction} nulls last`;
    default:
      return sql`lower(m.display_name) ${direction} nulls last`;
  }
}

function conditionsOf(orgId: string, query: CommunityMembersQuery): SQL[] {
  const conditions: SQL[] = [];
  const search = query.search?.trim();
  if (search) {
    conditions.push(personMatches(sql`m`, search));
  }
  if (query.team !== undefined) {
    conditions.push(query.team ? sql`m.team` : sql`not m.team`);
  }
  if (query.notInSpace) {
    conditions.push(sql`(
      not m.opens_every_space
      and not exists (
        select 1 from space_members placed
        where placed.org_id = ${orgId}
          and placed.space_id = ${query.notInSpace}
          and placed.org_user_id = m.org_user_id
          and placed.status <> 'revoked'
      )
    )`);
  }
  if (query.excluding?.length) {
    conditions.push(sql`not (m.org_user_id = any(${textArray(query.excluding)}))`);
  }
  return conditions;
}

export async function listCommunityMembers(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  communityId: string,
  query: CommunityMembersQuery,
  scope: CommunityPeopleScope,
): Promise<Page<CommunityMemberListItem>> {
  const orgId = scope.orgId;
  const defaults = ports.roles.defaults;
  const org = sql`${orgId}`;
  const community = sql`${communityId}`;
  const sees = sql`(
    ${covers(scope.moderates, sql`c.id`)}
    or ${communityMemberWith(standingOf(scope), org, sql`${scope.viewerId}`, sql`c.id`)}
  )`;
  const conditions = conditionsOf(orgId, query);
  const result = await db.execute<CommunityMemberRecord>(sql`
    with ${personCtes(orgId)},
    viewer as (
      select exists (
        select 1 from communities c
        where c.org_id = ${orgId} and c.id = ${communityId} and ${sees}
      ) as found
    ),
    member as (
      select cp.*,
        ${opensEverySpace(defaults, org, sql`ou.id`, community)} as opens_every_space
      from org_users ou
      cross join viewer v
      join lateral ${communityPerson(defaults, orgId, sql`ou.id`, community, scope.people)} cp on true
      where ou.org_id = ${orgId}
        and v.found
        and ${communityMember(defaults, org, sql`ou.id`, community)}
    ),
    matched as (
      select m.* from member m
      ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ),
    paged as (
      select m.org_user_id,
        (row_number() over (order by ${orderOf(query.sort)}, m.org_user_id))::int as ordinal
      from matched m
      order by ordinal
      ${pageBounds(query)}
    )
    select counted.total, v.found, paged.ordinal as position,
      m.org_user_id, m.first_name, m.last_name, m.display_name, m.headline, m.bio,
      m.image_asset_id, m.email, m.team, m.role_name, m.opens_every_space
    from (select count(*)::int as total from matched) counted
    cross join viewer v
    left join paged on true
    left join matched m on m.org_user_id = paged.org_user_id
    order by paged.ordinal
  `);
  if (!result.rows[0]?.found) {
    throw new NotFoundError("Community", communityId);
  }
  return toPage(result.rows, query, (row) => ({
    ...toCommunityPerson(ports, orgId, row),
    opensEverySpace: row.opens_every_space,
  }));
}
