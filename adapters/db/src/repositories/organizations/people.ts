import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  Invite,
  OrgUser,
  OrgUsersQuery,
  Page,
  TeamQuery,
  TeamRow,
  TeamScope,
} from "@headless-lms/core/organizations";
import type { ContentType } from "@headless-lms/core/types";
import { invites, orgUsers } from "../../schema/organizations.js";

function textArray(values: string[]): SQL {
  return sql`${sql.param(values)}::text[]`;
}

export async function findOrgUsers(
  db: NodePgDatabase,
  orgId: string,
  filter: OrgUsersQuery,
): Promise<OrgUser[]> {
  if (filter.ids?.length === 0 || filter.userIds?.length === 0) {
    return [];
  }
  return db
    .select()
    .from(orgUsers)
    .where(
      and(
        eq(orgUsers.orgId, orgId),
        filter.status ? eq(orgUsers.status, filter.status) : undefined,
        filter.ids ? sql`${orgUsers.id} = any(${textArray(filter.ids)})` : undefined,
        filter.userIds ? sql`${orgUsers.userId} = any(${textArray(filter.userIds)})` : undefined,
      ),
    )
    .orderBy(asc(orgUsers.id));
}

export async function findInvitesByEmails(
  db: NodePgDatabase,
  orgId: string,
  emails: string[],
): Promise<Invite[]> {
  if (emails.length === 0) {
    return [];
  }
  const lowered = [...new Set(emails.map((email) => email.toLowerCase()))];
  return db
    .selectDistinctOn([sql`lower(${invites.email})`])
    .from(invites)
    .where(and(eq(invites.orgId, orgId), sql`lower(${invites.email}) = any(${textArray(lowered)})`))
    .orderBy(
      sql`lower(${invites.email})`,
      sql`(${invites.status} = 'pending') desc`,
      sql`${invites.createdAt} desc`,
      sql`${invites.id} desc`,
    );
}

type TeamRecord = {
  id: string;
  user_id: string;
  status: OrgUser["status"];
  created_at: Date | string;
  org_role_key: string | null;
  items: { contentId: string; contentType: string; roleKey: string }[];
};

function teamSource(orgId: string, scope: TeamScope): SQL {
  const invitedIds = scope.invited.map((row) => row.orgUserId);
  const invitedRoles = scope.invited.map((row) => row.roleKey);
  const invitedAt = scope.invited.map((row) => row.invitedAt.toISOString());
  return sql`
    invited (org_user_id, role_key, invited_at) as (
      select ids.org_user_id, ids.role_key, ids.invited_at::timestamptz
      from unnest(${textArray(invitedIds)}, ${textArray(invitedRoles)}, ${textArray(invitedAt)})
        as ids(org_user_id, role_key, invited_at)
    ),
    held as (
      select ra.org_user_id,
        max(ra.role_key) filter (where ra.content_id is null) as org_role_key,
        coalesce(array_agg(ra.role_key) filter (where ra.content_id is not null), '{}') as item_role_keys
      from role_assignments ra
      where ra.org_id = ${orgId}
      group by ra.org_user_id
    ),
    team as (
      select org_user_id as id from held
      union
      select org_user_id from invited where role_key <> ${scope.memberRoleKey}
    )`;
}

function teamFilters(scope: TeamScope): SQL {
  const orgRole = sql`coalesce(i.role_key, held.org_role_key, ${scope.memberRoleKey})`;
  const filters: SQL[] = [];
  if (scope.statuses) {
    filters.push(sql`and ou.status = any(${textArray(scope.statuses)})`);
  }
  if (scope.roleKeys) {
    const keys = textArray(scope.roleKeys);
    filters.push(sql`and (${orgRole} = any(${keys}) or held.item_role_keys && ${keys})`);
  }
  return sql.join(filters, sql` `);
}

function teamFrom(orgId: string, people: string[] | undefined): SQL {
  return sql`
    from team t
    join org_users ou on ou.org_id = ${orgId} and ou.id = t.id
    left join held on held.org_user_id = ou.id
    left join invited i on i.org_user_id = ou.id and ou.status = 'invited'
    ${
      people
        ? sql`join unnest(${textArray(people)}) with ordinality as named(org_user_id, position)
            on named.org_user_id = ou.id`
        : sql``
    }`;
}

export async function findTeamOrgUsers(
  db: NodePgDatabase,
  orgId: string,
  scope: TeamScope,
): Promise<OrgUser[]> {
  const result = await db.execute<{
    id: string;
    user_id: string;
    status: OrgUser["status"];
    created_at: Date | string;
    updated_at: Date | string;
  }>(sql`
    with ${teamSource(orgId, scope)}
    select ou.org_id, ou.id, ou.user_id, ou.status, ou.created_at, ou.updated_at
    ${teamFrom(orgId, undefined)}
    where true ${teamFilters(scope)}
    order by ou.id
  `);
  return result.rows.map((row) => ({
    orgId,
    id: row.id,
    userId: row.user_id,
    status: row.status,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  }));
}

export async function findTeam(
  db: NodePgDatabase,
  orgId: string,
  query: TeamQuery,
): Promise<Page<TeamRow>> {
  const way = query.sort.direction === "desc" ? sql`desc` : sql`asc`;
  const roleKeys = query.roleNames.map((role) => role.key);
  const roleNames = query.roleNames.map((role) => role.name);
  const orgRole = sql`coalesce(i.role_key, held.org_role_key, ${query.memberRoleKey})`;
  const roleName = sql`coalesce((
    select rn.name from unnest(${textArray(roleKeys)}, ${textArray(roleNames)}) as rn(key, name)
    where rn.key = ${orgRole}
  ), ${orgRole})`;
  const order = (() => {
    switch (query.sort.field) {
      case "role":
        return sql`lower(${roleName}) ${way}, ou.id ${way}`;
      case "status":
        return sql`ou.status ${way}, ${query.people ? sql`named.position, ` : sql``}ou.id ${way}`;
      case "joinedAt":
        return sql`case when ou.status = 'active' then ou.created_at end ${way} nulls last, ou.id ${way}`;
      case "invitedAt":
        return sql`i.invited_at ${way} nulls last, ou.id ${way}`;
      default:
        return query.people ? sql`named.position` : sql`ou.id ${way}`;
    }
  })();
  const from = teamFrom(orgId, query.people);
  const where = sql`where true ${teamFilters(query)}`;
  const [page, counted] = await Promise.all([
    db.execute<TeamRecord>(sql`
      with ${teamSource(orgId, query)}
      select ou.id, ou.user_id, ou.status, ou.created_at, held.org_role_key,
        coalesce((
          select json_agg(json_build_object(
              'contentId', ra.content_id,
              'contentType', ra.content_type,
              'roleKey', ra.role_key) order by ra.created_at, ra.content_id)
          from role_assignments ra
          where ra.org_id = ${orgId} and ra.org_user_id = ou.id and ra.content_id is not null
        ), '[]'::json) as items
      ${from}
      ${where}
      order by ${order}
      limit ${query.pageSize}
      offset ${(query.page - 1) * query.pageSize}
    `),
    db.execute<{ total: string | number }>(sql`
      with ${teamSource(orgId, query)}
      select count(*) as total
      ${from}
      ${where}
    `),
  ]);
  return {
    rows: page.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      status: row.status,
      joinedAt: new Date(row.created_at),
      orgRoleKey: row.org_role_key,
      items: row.items.map((item) => ({
        contentId: item.contentId,
        contentType: item.contentType as ContentType,
        roleKey: item.roleKey,
      })),
    })),
    total: Number(counted.rows[0]?.total ?? 0),
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function findPendingTeamInvites(
  db: NodePgDatabase,
  orgId: string,
  memberRoleKey: string,
): Promise<Invite[]> {
  return db
    .select()
    .from(invites)
    .where(
      and(
        eq(invites.orgId, orgId),
        eq(invites.status, "pending"),
        sql`${invites.roleKey} <> ${memberRoleKey}`,
      ),
    )
    .orderBy(asc(invites.id));
}
