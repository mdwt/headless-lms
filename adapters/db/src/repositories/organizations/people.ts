import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  Invite,
  OrgUser,
  OrgUsersQuery,
  Page,
  TeamPageQuery,
  TeamRecord,
} from "@headless-lms/core/organizations";
import type { ContentType } from "@headless-lms/core/types";
import type { DbExecutor } from "../../client.js";
import { invites, orgUsers } from "../../schema/organizations.js";
import { contentTitleOf } from "../content-title.js";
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

const ou = orgUserRef("ou");

function textArray(values: string[]): SQL {
  return sql`${sql.param(values)}::text[]`;
}

export async function findOrgUsers(
  db: NodePgDatabase,
  orgId: string,
  filter: OrgUsersQuery,
): Promise<OrgUser[]> {
  if (filter.userIds?.length === 0) {
    return [];
  }
  return db
    .select()
    .from(orgUsers)
    .where(
      and(
        eq(orgUsers.orgId, orgId),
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

type TeamRow = PersonRow & {
  id: string;
  status: OrgUser["status"];
  created_at: Date | string;
  org_role_key: string | null;
  invite_role_key: string | null;
  invited_at: Date | string | null;
  items: { contentId: string; contentType: string; roleKey: string; title: string | null }[];
};

export async function teamPage(
  db: DbExecutor,
  orgId: string,
  query: TeamPageQuery,
): Promise<Page<TeamRecord>> {
  const { field, direction } = query.sort;
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const id = sql`listed.id`;
  const roleKeys = query.roleNames.map((role) => role.key);
  const roleNames = query.roleNames.map((role) => role.name);
  const order = (() => {
    switch (field) {
      case "role":
        return sql`lower(coalesce((
          select rn.name from unnest(${textArray(roleKeys)}, ${textArray(roleNames)}) as rn(key, name)
          where rn.key = listed.org_role
        ), listed.org_role)) ${way}, ${id} ${way}`;
      case "status":
        return sql`listed.status ${way}, ${id} ${way}`;
      case "joinedAt":
        return sql`case when listed.status = 'active' then listed.created_at end ${way} nulls last, ${id} ${way}`;
      case "invitedAt":
        return sql`listed.invited_at ${way} nulls last, ${id} ${way}`;
      case "email":
        return personOrder("email", direction, id);
      default:
        return personOrder("name", direction, id);
    }
  })();
  const inviteRole = sql`case when ou.status = 'invited' and person_invite.status = 'pending'
    then person_invite.role end`;
  const orgRole = sql`coalesce(${inviteRole}, held.org_role_key, ${query.memberRoleKey})`;
  const filters: SQL[] = [
    sql`ou.org_id = ${orgId}`,
    sql`(held.org_user_id is not null or (ou.status = 'invited'
      and person_invite.status = 'pending' and person_invite.role <> ${query.memberRoleKey}))`,
  ];
  if (query.statuses) {
    filters.push(sql`ou.status = any(${textArray(query.statuses)})`);
  }
  if (query.roleKeys) {
    const keys = textArray(query.roleKeys);
    filters.push(sql`(${orgRole} = any(${keys}) or held.item_role_keys && ${keys})`);
  }
  const page = await listPage<TeamRow>(db, {
    listed: sql`
      select ou.id, ou.status, ou.created_at, held.org_role_key,
        ${inviteRole} as invite_role_key, ${orgRole} as org_role,
        case when person_invite.status = 'pending' then person_invite.created_at end as invited_at,
        ${personColumns(ou)}
      from org_users ou
      ${personJoin(orgId, ou)}
      left join (
        select ra.org_user_id,
          max(ra.role_key) filter (where ra.content_id is null) as org_role_key,
          coalesce(array_agg(ra.role_key) filter (where ra.content_id is not null), '{}') as item_role_keys
        from role_assignments ra
        where ra.org_id = ${orgId}
        group by ra.org_user_id
      ) held on held.org_user_id = ou.id
      where ${sql.join(filters, sql` and `)}`,
    where: personSearch(query.search, "admin"),
    order,
    page: query.page,
    pageSize: query.pageSize,
    extra: sql`coalesce((
      select json_agg(json_build_object(
          'contentId', ra.content_id,
          'contentType', ra.content_type,
          'roleKey', ra.role_key,
          'title', ${contentTitleOf(sql`ra.org_id`, sql`ra.content_id`)}
        ) order by ra.created_at, ra.content_id)
      from role_assignments ra
      where ra.org_id = ${orgId} and ra.org_user_id = paged.id and ra.content_id is not null
    ), '[]'::json) as items`,
  });
  return {
    rows: page.rows.map((row) => ({
      profile: profileFrom(row.id, row),
      joinedAt: new Date(row.created_at),
      orgRoleKey: row.org_role_key,
      inviteRoleKey: row.invite_role_key,
      invitedAt: row.invited_at ? new Date(row.invited_at) : null,
      items: row.items.map((item) => ({
        contentId: item.contentId,
        contentType: item.contentType as ContentType,
        roleKey: item.roleKey,
        title: item.title,
      })),
    })),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
