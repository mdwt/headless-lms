import { sql, type SQL } from "drizzle-orm";

export function holdsActiveGrant(orgId: SQL, orgUserId: SQL, contentId: SQL): SQL {
  return sql`exists (
    select 1 from content_access ca
    where ca.org_id = ${orgId}
      and ca.org_user_id = ${orgUserId}
      and ca.content_id = ${contentId}
  )`;
}
