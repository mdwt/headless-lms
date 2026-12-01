import { sql, type SQL } from "drizzle-orm";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  CommunityMemberListItem,
  CommunityMemberSort,
  CommunityMembersQuery,
  Page,
} from "@headless-lms/core/types";
import { communityMember, opensEverySpace, peopleStanding, viewerStanding } from "../access.js";
import type { QueryDb } from "../db.js";
import { textArray } from "../../sql/values.js";
import { personBadge, personBadges, personCtes } from "../organizations/sql.js";
import { pagedSelect, toPage, type Counted } from "../page.js";
import {
  personMatches,
  toCommunityPerson,
  type CommunityPersonRecord,
} from "./community-person.js";
import type { EntitlementsQueryPorts } from "../entitlements.js";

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
  scope: CommunityScope,
): Promise<Page<CommunityMemberListItem>> {
  const orgId = scope.orgId;
  const defaults = ports.roles.defaults;
  const org = sql`${orgId}`;
  const community = sql`${communityId}`;
  const sees = communityMember(viewerStanding(scope), sql`c.id`);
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
      select p.id as org_user_id, p.first_name, p.last_name, p.display_name, p.headline, p.bio,
        p.image_asset_id, p.email,
        ${query.team !== undefined ? sql`badge.team,` : sql``}
        ${opensEverySpace(peopleStanding(defaults, org, sql`ou.id`), community)} as opens_every_space
      from org_users ou
      cross join viewer v
      join person p on p.id = ou.id
      ${
        query.team !== undefined
          ? sql`join lateral ${personBadges(defaults, org, sql`ou.id`, community)} badge on true`
          : sql``
      }
      where ou.org_id = ${orgId}
        and v.found
        and ${communityMember(peopleStanding(defaults, org, sql`ou.id`), community)}
    ),
    matched as (
      select m.* from member m
      ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ),
    ${pagedSelect({
      from: sql`matched`,
      key: sql`m.org_user_id`,
      orderBy: sql`${orderOf(query.sort)}, m.org_user_id`,
      request: query,
      counted: { found: sql`(select v.found from viewer v)` },
      columns: sql`m.org_user_id, m.first_name, m.last_name, m.display_name, m.headline, m.bio,
        m.image_asset_id, m.email, shown.team, shown.role_name, m.opens_every_space`,
      joins: sql`left join matched m on m.org_user_id = paged.org_user_id
        left join lateral ${personBadge(defaults, org, sql`paged.org_user_id`, community)} shown on true`,
    })}
  `);
  if (!result.rows[0]?.found) {
    throw new NotFoundError("Community", communityId);
  }
  return toPage(result.rows, query, (row) => ({
    ...toCommunityPerson(ports, orgId, row),
    opensEverySpace: row.opens_every_space,
  }));
}
