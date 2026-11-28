import { sql, type SQL } from "drizzle-orm";
import { parseSort } from "@headless-lms/core/schemas";
import type {
  AssignmentRow,
  CommunityMemberPageQuery,
  CommunityMemberRecord,
  DirectoryPageQuery,
  DirectoryRecord,
  Page,
  StoredOrgRole,
  StudentPageQuery,
  StudentRecord,
} from "@headless-lms/core/organizations";
import type { ContentType, Level, Permission } from "@headless-lms/core/types";
import type { DbExecutor } from "../../client.js";
import {
  listPage,
  orgUserRef,
  personColumns,
  personJoin,
  personOrder,
  personSearch,
  profileFrom,
  type PersonRow,
} from "../person.js";
import { holdsRoleOn, opensEverySpaceOf } from "../role-holding.js";
import { activityPublished } from "../activity-published.js";
import { holdsCommunity } from "../reporting-access.js";

const ou = orgUserRef("ou");

type AssignmentJson = {
  roleKey: string;
  contentId: string | null;
  contentType: string | null;
  title: string | null;
};

type StoredRoleJson = {
  key: string;
  name: string | null;
  description: string | null;
  base: string;
  levels: Level[] | null;
  permissions: Partial<Record<Permission, boolean>>;
  team: boolean | null;
};

function assignmentsOf(orgId: string, orgUserId: SQL): SQL {
  return sql`coalesce((
    select json_agg(json_build_object(
        'roleKey', ra.role_key,
        'contentId', ra.content_id,
        'contentType', ra.content_type,
        'title', case when ra.content_id is null then null else coalesce(
          (select t.title from courses t where t.org_id = ra.org_id and t.id = ra.content_id),
          (select t.title from downloads t where t.org_id = ra.org_id and t.id = ra.content_id),
          (select t.title from communities t where t.org_id = ra.org_id and t.id = ra.content_id),
          (select t.title from events t where t.org_id = ra.org_id and t.id = ra.content_id)
        ) end
      ) order by ra.created_at, ra.content_id)
    from role_assignments ra
    where ra.org_id = ${orgId} and ra.org_user_id = ${orgUserId}
  ), '[]'::json)`;
}

function storedRolesOf(orgId: string): SQL {
  return sql`coalesce((
    select json_agg(json_build_object(
        'key', r.key, 'name', r.name, 'description', r.description, 'base', r.base,
        'levels', r.levels, 'permissions', r.permissions, 'team', r.team
      ) order by r.created_at, r.id)
    from org_roles r where r.org_id = ${orgId}
  ), '[]'::json)`;
}

function toAssignments(rows: AssignmentJson[]): (AssignmentRow & { title: string | null })[] {
  return rows.map((row) => ({
    roleKey: row.roleKey,
    contentId: row.contentId,
    contentType: row.contentType as ContentType | null,
    title: row.title,
  }));
}

function toStoredRoles(rows: StoredRoleJson[]): StoredOrgRole[] {
  return rows.map((row) => ({
    key: row.key,
    name: row.name,
    description: row.description,
    base: row.base,
    levels: row.levels,
    permissions: row.permissions,
    team: row.team,
  }));
}

const hasOrgRole = sql`exists (
  select 1 from role_assignments org_role
  where org_role.org_id = ou.org_id and org_role.org_user_id = ou.id and org_role.content_id is null
)`;

function avgProgressOf(orgId: string, orgUserId: SQL): SQL {
  return sql`coalesce((
    select round(avg(per_course.progress))
    from (
      select case
        when count(a.id) = 0 then 0
        else round(
          least(count(pr.id) filter (where pr.completed_at is not null)::numeric / count(a.id), 1) * 100
        )
      end as progress
      from (
        select distinct ca.content_id
        from content_access ca
        join courses c on c.org_id = ca.org_id and c.id = ca.content_id
        where ca.org_id = ${orgId} and ca.org_user_id = ${orgUserId}
      ) held
      left join activities a
        on a.org_id = ${orgId} and a.course_id = held.content_id
        and ${activityPublished(sql`a.settings`)}
      left join progress_records pr
        on pr.org_id = ${orgId} and pr.org_user_id = ${orgUserId}
        and pr.target_type = 'activity' and pr.target_id = a.id
      group by held.content_id
    ) per_course
  ), 0)::int`;
}

function studentSortJoin(orgId: string, field: string): { columns: SQL; joins: SQL } {
  switch (field) {
    case "avgProgress":
      return {
        columns: sql`, coalesce(student_progress.avg_progress, 0) as sort_value`,
        joins: sql`left join (
          select per_course.org_user_id, round(avg(per_course.progress)) as avg_progress
          from (
            select held.org_user_id,
              case when coalesce(lessons.total, 0) = 0 then 0
                else round(least(coalesce(completed.done, 0)::numeric / lessons.total, 1) * 100)
              end as progress
            from (
              select distinct ca.org_user_id, ca.content_id as course_id
              from content_access ca
              join courses c on c.org_id = ca.org_id and c.id = ca.content_id
              where ca.org_id = ${orgId}
            ) held
            left join (
              select a.course_id, count(*) as total from activities a
              where a.org_id = ${orgId} and ${activityPublished(sql`a.settings`)}
              group by a.course_id
            ) lessons on lessons.course_id = held.course_id
            left join (
              select pr.org_user_id, a.course_id, count(*) as done
              from progress_records pr
              join activities a on a.org_id = pr.org_id and a.id = pr.target_id
              where pr.org_id = ${orgId} and pr.target_type = 'activity'
                and pr.completed_at is not null and ${activityPublished(sql`a.settings`)}
              group by pr.org_user_id, a.course_id
            ) completed on completed.org_user_id = held.org_user_id
              and completed.course_id = held.course_id
          ) per_course
          group by per_course.org_user_id
        ) student_progress on student_progress.org_user_id = ou.id`,
      };
    case "lastActivityAt":
      return {
        columns: sql`, last_active.last_active_at as sort_value`,
        joins: sql`left join (
          select pr.org_user_id, max(pr.updated_at) as last_active_at
          from progress_records pr where pr.org_id = ${orgId}
          group by pr.org_user_id
        ) last_active on last_active.org_user_id = ou.id`,
      };
    case "entitlementCount":
      return {
        columns: sql`, coalesce(grant_count.total, 0) as sort_value`,
        joins: sql`left join (
          select e.org_user_id, count(*) as total from entitlements e
          where e.org_id = ${orgId}
          group by e.org_user_id
        ) grant_count on grant_count.org_user_id = ou.id`,
      };
    default:
      return { columns: sql``, joins: sql`` };
  }
}

type StudentRow = PersonRow & {
  id: string;
  status: StudentRecord["status"];
  created_at: Date | string;
  entitlement_count: number | string;
  avg_progress: number | string;
  last_active_at: Date | string | null;
  assignments: AssignmentJson[];
};

export async function studentPage(
  db: DbExecutor,
  orgId: string,
  query: StudentPageQuery,
): Promise<(Page<StudentRecord> & { storedRoles: StoredOrgRole[] }) | null> {
  const { field, direction } = parseSort(query.sort ?? "name");
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.id`;
  const sortBy = studentSortJoin(orgId, field);
  const order = (() => {
    switch (field) {
      case "joinedAt":
        return sql`listed.created_at ${way}, ${id} ${way}`;
      case "lastActivityAt":
        return sql`listed.sort_value ${way} nulls last, ${id} ${way}`;
      case "avgProgress":
      case "entitlementCount":
        return sql`listed.sort_value ${way}, ${id} ${way}`;
      case "email":
        return personOrder("email", direction, id);
      default:
        return personOrder("name", direction, id);
    }
  })();
  const filters: SQL[] = [sql`ou.org_id = ${orgId}`];
  if (query.id !== undefined) {
    filters.push(sql`ou.id = ${query.id}`);
  }
  if (query.students) {
    filters.push(sql`not ${hasOrgRole}`);
    filters.push(sql`not (ou.status = 'invited' and person_invite.status = 'pending'
      and person_invite.role <> ${query.memberRoleKey})`);
  }
  if (query.withoutAccessTo) {
    filters.push(sql`not exists (
      select 1 from content_access ca
      where ca.org_id = ou.org_id and ca.org_user_id = ou.id
        and ca.content_id = ${query.withoutAccessTo}
    )`);
  }
  const paged = sql`paged.id`;
  const page = await listPage<StudentRow>(db, {
    listed: sql`
      select ou.id, ou.status, ou.created_at, ${personColumns(ou)} ${sortBy.columns}
      from org_users ou
      ${personJoin(orgId, ou)}
      ${sortBy.joins}
      where ${sql.join(filters, sql` and `)}`,
    where: personSearch(query.search, "admin"),
    order,
    page: query.page,
    pageSize: query.pageSize,
    head: sql`${
      query.withoutAccessTo
        ? sql`exists (select 1 from content_items ci
            where ci.org_id = ${orgId} and ci.id = ${query.withoutAccessTo})`
        : sql`true`
    } as found, ${storedRolesOf(orgId)} as stored_roles`,
    extra: sql`(select count(*)::int from entitlements e
        where e.org_id = ${orgId} and e.org_user_id = ${paged}) as entitlement_count,
      ${avgProgressOf(orgId, paged)} as avg_progress,
      (select max(pr.updated_at) from progress_records pr
        where pr.org_id = ${orgId} and pr.org_user_id = ${paged}) as last_active_at,
      ${assignmentsOf(orgId, paged)} as assignments`,
  });
  if (page.head.found !== true) {
    return null;
  }
  return {
    rows: page.rows.map((row) => ({
      ...profileFrom(row.id, row),
      status: row.status,
      joinedAt: new Date(row.created_at).toISOString(),
      entitlementCount: Number(row.entitlement_count),
      avgProgress: Number(row.avg_progress),
      lastActivityAt: row.last_active_at ? new Date(row.last_active_at).toISOString() : null,
      assignments: toAssignments(row.assignments),
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
    storedRoles: toStoredRoles((page.head.stored_roles as StoredRoleJson[]) ?? []),
  };
}

type MemberRow = PersonRow & { id: string; assignments: AssignmentJson[] };

export async function directoryPage(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  query: DirectoryPageQuery,
): Promise<Page<DirectoryRecord> | null> {
  const direction = query.sort === "-name" ? "desc" : "asc";
  const paged = sql`paged.id`;
  const page = await listPage<MemberRow>(db, {
    listed: sql`
      select ou.id, ${personColumns(ou)}
      from org_users ou
      ${personJoin(orgId, ou)}
      where ou.org_id = ${orgId}
        and (${holdsRoleOn(ou, communityId, query.readers)}
          or ${holdsCommunity(ou.orgId, ou.id, sql`${communityId}`)})`,
    where: personSearch(query.search, "shownName"),
    order: personOrder("shownName", direction, sql`listed.id`),
    page: query.page,
    pageSize: query.pageSize,
    head: sql`exists (select 1 from communities c
      where c.org_id = ${orgId} and c.id = ${communityId}) as found`,
    extra: sql`${assignmentsOf(orgId, paged)} as assignments`,
  });
  if (page.head.found !== true) {
    return null;
  }
  return {
    rows: page.rows.map((row) => ({
      profile: profileFrom(row.id, row),
      assignments: toAssignments(row.assignments),
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

type CommunityMemberRow = MemberRow & { opens_every_space: boolean };

export async function communityMemberPage(
  db: DbExecutor,
  orgId: string,
  communityId: string,
  query: CommunityMemberPageQuery,
): Promise<Page<CommunityMemberRecord> | null | "space"> {
  const { field, direction } = parseSort(query.sort ?? "name");
  const opens = opensEverySpaceOf(ou, communityId, query.openers);
  const filters: SQL[] = [
    sql`ou.org_id = ${orgId}`,
    sql`exists (
      select 1 from content_access ca
      where ca.org_id = ou.org_id and ca.org_user_id = ou.id and ca.content_id = ${communityId}
    )`,
  ];
  if (query.notInSpace) {
    filters.push(sql`not exists (
      select 1 from space_members sm
      where sm.org_id = ou.org_id and sm.org_user_id = ou.id
        and sm.space_id = ${query.notInSpace} and sm.status <> 'revoked'
    )`);
    filters.push(sql`not ${opens}`);
  }
  const paged = sql`paged.id`;
  const page = await listPage<CommunityMemberRow>(db, {
    listed: sql`
      select ou.id, ${opens} as opens_every_space, ${personColumns(ou)}
      from org_users ou
      ${personJoin(orgId, ou)}
      where ${sql.join(filters, sql` and `)}`,
    where: personSearch(query.search, "admin"),
    order: personOrder(field === "email" ? "email" : "name", direction, sql`listed.id`),
    page: query.page,
    pageSize: query.pageSize,
    head: sql`exists (select 1 from communities c
        where c.org_id = ${orgId} and c.id = ${communityId}) as found,
      ${
        query.notInSpace
          ? sql`exists (select 1 from spaces s where s.org_id = ${orgId}
              and s.id = ${query.notInSpace} and s.community_id = ${communityId})`
          : sql`true`
      } as space_found`,
    extra: sql`${assignmentsOf(orgId, paged)} as assignments`,
  });
  if (page.head.found !== true) {
    return null;
  }
  if (page.head.space_found !== true) {
    return "space";
  }
  return {
    rows: page.rows.map((row) => ({
      profile: profileFrom(row.id, row),
      assignments: toAssignments(row.assignments),
      opensEverySpace: row.opens_every_space === true,
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
