import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Invite, OrgUser, OrgUsersQuery } from "@headless-lms/core/organizations";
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
