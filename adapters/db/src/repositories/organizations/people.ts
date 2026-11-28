import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  Invite,
  OrgUser,
  OrgUsersFilter,
  TeamQuery,
  TeamRow,
} from "@headless-lms/core/organizations";
import type { ContentType } from "@headless-lms/core/types";
import { invites, orgUsers } from "../../schema/organizations.js";

function textArray(values: string[]): SQL {
  return sql`${sql.param(values)}::text[]`;
}

export async function findOrgUsers(
  db: NodePgDatabase,
  orgId: string,
  filter: OrgUsersFilter,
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

export async function findTeam(
  db: NodePgDatabase,
  orgId: string,
  query: TeamQuery,
): Promise<TeamRow[]> {
  const invitedIds = query.invited.map((row) => row.orgUserId);
  const invitedRoles = query.invited.map((row) => row.roleKey);
  const orgRole = sql`coalesce(i.role_key, held.org_role_key, ${query.memberRoleKey})`;
  const filters: SQL[] = [];
  if (query.status) {
    filters.push(sql`and ou.status = ${query.status}`);
  }
  if (query.roleKey) {
    filters.push(
      sql`and (${orgRole} = ${query.roleKey} or ${query.roleKey} = any(held.item_role_keys))`,
    );
  }
  const result = await db.execute<TeamRecord>(sql`
    with invited (org_user_id, role_key) as (
      select * from unnest(${textArray(invitedIds)}, ${textArray(invitedRoles)})
    ),
    held as (
      select ra.org_user_id,
        max(ra.role_key) filter (where ra.content_id is null) as org_role_key,
        coalesce(array_agg(ra.role_key) filter (where ra.content_id is not null), '{}') as item_role_keys,
        coalesce(json_agg(json_build_object(
            'contentId', ra.content_id,
            'contentType', ra.content_type,
            'roleKey', ra.role_key) order by ra.created_at, ra.content_id)
          filter (where ra.content_id is not null), '[]'::json) as items
      from role_assignments ra
      where ra.org_id = ${orgId}
      group by ra.org_user_id
    ),
    team as (
      select org_user_id as id from held
      union
      select org_user_id from invited where role_key <> ${query.memberRoleKey}
    )
    select ou.id, ou.user_id, ou.status, ou.created_at,
      held.org_role_key, coalesce(held.items, '[]'::json) as items
    from team t
    join org_users ou on ou.org_id = ${orgId} and ou.id = t.id
    left join held on held.org_user_id = ou.id
    left join invited i on i.org_user_id = ou.id and ou.status = 'invited'
    where true ${sql.join(filters, sql` `)}
    order by ou.id
  `);
  return result.rows.map((row) => ({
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
  }));
}
