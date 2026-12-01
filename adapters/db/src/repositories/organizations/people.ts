import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { OrgUser, OrgUsersQuery } from "@headless-lms/core/organizations";
import { orgUsers } from "../../schema/organizations.js";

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
