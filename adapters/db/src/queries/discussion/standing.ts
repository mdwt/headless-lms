import { sql, type SQL } from "drizzle-orm";

export function communityExists(orgId: SQL, communityId: SQL): SQL {
  return sql`exists (
    select 1 from communities ce_community
    where ce_community.org_id = ${orgId} and ce_community.id = ${communityId}
  )`;
}
