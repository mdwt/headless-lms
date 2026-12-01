import { sql, type SQL } from "drizzle-orm";
import { MEMBER_ROLE_KEY } from "@headless-lms/core/organizations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  ContentType,
  ItemRole,
  OrgUserStatus,
  Page,
  PeopleQuery,
  PeopleSort,
  PersonDetail,
  PersonListItem,
} from "@headless-lms/core/types";
import { contains } from "../../repositories/contains.js";
import { holdsActiveGrant } from "../access.js";
import { contentTitleOf } from "../content-title.js";
import type { QueryDb } from "../db.js";
import { pageBounds, toPage, type Counted, type PageRequest } from "../page.js";
import {
  defaultRoleCte,
  personCtes,
  roleCte,
  textArray,
  toDate,
  type OrganizationsQueryPorts,
} from "./sql.js";

type PersonRecord = Counted & {
  id: string;
  status: OrgUserStatus;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  image_asset_id: string | null;
  joined_at: Date | string | null;
  invited_at: Date | string | null;
  org_role_key: string;
  org_role_name: string;
  is_owner: boolean;
  entitlement_count: number;
  avg_progress: number;
  last_active_at: Date | string | null;
  items: {
    contentId: string;
    contentType: string;
    title: string;
    roleKey: string;
    roleName: string;
  }[];
};

type Figure = (orgId: string, people: SQL) => SQL;

const grantCounts: Figure = (orgId, people) => sql`(
  select e.org_user_id, count(*)::int as value
  from entitlements e
  where e.org_id = ${orgId} and e.org_user_id in (select id from ${people})
  group by e.org_user_id
)`;

const lastActive: Figure = (orgId, people) => sql`(
  select pr.org_user_id, max(pr.updated_at) as value
  from progress_records pr
  where pr.org_id = ${orgId} and pr.org_user_id in (select id from ${people})
  group by pr.org_user_id
)`;

const published = sql`coalesce((a.settings ->> 'published')::boolean, true)`;

const avgProgress: Figure = (orgId, people) => sql`(
  select held.org_user_id, round(avg(
    case
      when coalesce(lessons.total, 0) = 0 then 0
      else round(least(coalesce(done.total, 0)::numeric / lessons.total, 1) * 100)
    end
  ))::int as value
  from (
    select distinct ca.org_user_id, ca.content_id as course_id
    from content_access ca
    join courses c on c.org_id = ca.org_id and c.id = ca.content_id
    where ca.org_id = ${orgId} and ca.org_user_id in (select id from ${people})
  ) held
  left join (
    select a.course_id, count(*) as total
    from activities a
    where a.org_id = ${orgId} and ${published}
    group by a.course_id
  ) lessons on lessons.course_id = held.course_id
  left join (
    select pr.org_user_id, a.course_id, count(*) as total
    from progress_records pr
    join activities a on a.org_id = pr.org_id and a.id = pr.target_id
    where pr.org_id = ${orgId}
      and pr.target_type = 'activity'
      and pr.completed_at is not null
      and ${published}
      and pr.org_user_id in (select id from ${people})
    group by pr.org_user_id, a.course_id
  ) done on done.org_user_id = held.org_user_id and done.course_id = held.course_id
  group by held.org_user_id
)`;

interface Ordering {
  by: SQL;
  figure?: Figure;
}

function orderingOf(sort: PeopleSort | undefined): Ordering {
  const field = sort?.replace(/^-/, "") ?? "name";
  const direction = sort?.startsWith("-") ? sql`desc` : sql`asc`;
  const named = (way: SQL) =>
    sql`(m.status = 'invited'), m.first_name ${way} nulls last, m.last_name ${way} nulls last, m.email ${way} nulls last`;
  const byName = named(sql`asc`);
  switch (field) {
    case "lastName":
      return {
        by: sql`(m.status = 'invited'), m.last_name ${direction} nulls last, m.first_name ${direction} nulls last, m.email ${direction} nulls last`,
      };
    case "email":
      return { by: sql`(m.status = 'invited'), m.email ${direction} nulls last` };
    case "role":
      return { by: sql`lower(m.org_role_name) ${direction}, ${byName}` };
    case "status":
      return { by: sql`m.status ${direction}, ${byName}` };
    case "joinedAt":
      return { by: sql`m.joined_at ${direction} nulls last, ${byName}` };
    case "invitedAt":
      return { by: sql`m.invited_at ${direction} nulls last, ${byName}` };
    case "entitlementCount":
      return { by: sql`coalesce(f.value, 0) ${direction}`, figure: grantCounts };
    case "avgProgress":
      return { by: sql`coalesce(f.value, 0) ${direction}`, figure: avgProgress };
    case "lastActiveAt":
      return { by: sql`f.value ${direction} nulls last`, figure: lastActive };
    default:
      return { by: named(direction) };
  }
}

interface PeopleFilter extends Omit<PeopleQuery, "page" | "pageSize"> {
  id?: string;
}

function conditionsOf(orgId: string, filter: PeopleFilter): SQL[] {
  const conditions: SQL[] = [];
  const search = filter.search?.trim();
  if (filter.id !== undefined) {
    conditions.push(sql`p.id = ${filter.id}`);
  }
  if (search) {
    conditions.push(sql`(
      ${contains(sql`p.first_name`, search)}
      or ${contains(sql`p.last_name`, search)}
      or ${contains(sql`p.email`, search)}
      or ${contains(sql`p.display_name`, search)}
      or ${contains(sql`concat_ws(' ', p.first_name, p.last_name)`, search)}
    )`);
  }
  if (filter.status) {
    conditions.push(sql`p.status = any(${textArray(filter.status)})`);
  }
  if (filter.orgRole) {
    conditions.push(sql`p.org_role_key = any(${textArray(filter.orgRole)})`);
  }
  if (filter.team !== undefined) {
    const team = sql`(
      p.org_role_key <> ${MEMBER_ROLE_KEY}
      or exists (
        select 1 from role_assignments ir
        where ir.org_id = ${orgId} and ir.org_user_id = p.id and ir.content_id is not null
      )
    )`;
    conditions.push(filter.team ? team : sql`not ${team}`);
  }
  if (filter.withoutAccessTo) {
    conditions.push(
      sql`not ${holdsActiveGrant(sql`${orgId}`, sql`p.id`, sql`${filter.withoutAccessTo}`)}`,
    );
  }
  return conditions;
}

async function readPeople(
  db: QueryDb,
  ports: OrganizationsQueryPorts,
  orgId: string,
  filter: PeopleFilter,
  request: PageRequest,
): Promise<Page<PersonListItem>> {
  const ordering = orderingOf(filter.sort);
  const conditions = conditionsOf(orgId, filter);
  const matched = sql`matched`;
  const paged = sql`paged`;
  const result = await db.execute<PersonRecord>(sql`
    with ${defaultRoleCte(ports.roles)},
    ${roleCte(orgId)},
    ${personCtes(orgId)},
    matched as (
      select p.*, coalesce(r.name, p.org_role_key) as org_role_name
      from person p
      left join role r on r.key = p.org_role_key
      ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ),
    paged as (
      select m.id, (row_number() over (order by ${ordering.by}, m.id))::int as ordinal
      from matched m
      ${ordering.figure ? sql`left join ${ordering.figure(orgId, matched)} f on f.org_user_id = m.id` : sql``}
      order by ordinal
      ${pageBounds(request)}
    )
    select counted.total, paged.ordinal as position,
      m.id, m.status, m.first_name, m.last_name, m.email, m.image_asset_id,
      m.joined_at, m.invited_at, m.org_role_key, m.org_role_name, m.is_owner,
      coalesce(grants.value, 0) as entitlement_count,
      coalesce(progress.value, 0) as avg_progress,
      active.value as last_active_at,
      coalesce(held.items, '[]'::json) as items
    from (select count(*)::int as total from matched) counted
    left join paged on true
    left join matched m on m.id = paged.id
    left join ${grantCounts(orgId, paged)} grants on grants.org_user_id = paged.id
    left join ${avgProgress(orgId, paged)} progress on progress.org_user_id = paged.id
    left join ${lastActive(orgId, paged)} active on active.org_user_id = paged.id
    left join lateral (
      select json_agg(json_build_object(
          'contentId', ra.content_id,
          'contentType', ra.content_type,
          'title', coalesce(${contentTitleOf(sql`ra.org_id`, sql`ra.content_id`)}, ''),
          'roleKey', ra.role_key,
          'roleName', coalesce(ir.name, ra.role_key))
        order by ra.created_at, ra.content_id) as items
      from role_assignments ra
      left join role ir on ir.key = ra.role_key
      where ra.org_id = ${orgId} and ra.org_user_id = paged.id and ra.content_id is not null
    ) held on true
    order by paged.ordinal
  `);
  return toPage(result.rows, request, (row) => ({
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    image: row.image_asset_id
      ? ports.fileUrls.publicImage(orgId, row.id, row.image_asset_id)
      : null,
    status: row.status,
    joinedAt: toDate(row.joined_at),
    invitedAt: toDate(row.invited_at),
    orgRole: { key: row.org_role_key, name: row.org_role_name },
    isOwner: row.is_owner,
    items: row.items.map((item): ItemRole => ({
      ...item,
      contentType: item.contentType as ContentType,
    })),
    entitlementCount: row.entitlement_count,
    avgProgress: row.avg_progress,
    lastActiveAt: toDate(row.last_active_at),
  }));
}

export function listPeople(
  db: QueryDb,
  ports: OrganizationsQueryPorts,
  query: PeopleQuery,
  scope: QueryScope,
): Promise<Page<PersonListItem>> {
  const { page, pageSize, ...filter } = query;
  return readPeople(db, ports, scope.orgId, filter, { page, pageSize });
}

export async function getPerson(
  db: QueryDb,
  ports: OrganizationsQueryPorts,
  orgUserId: string,
  scope: QueryScope,
): Promise<PersonDetail> {
  const found = await readPeople(
    db,
    ports,
    scope.orgId,
    { id: orgUserId },
    { page: 1, pageSize: 1 },
  );
  const [person] = found.rows;
  if (!person) {
    throw new NotFoundError("Person", orgUserId);
  }
  return person;
}
