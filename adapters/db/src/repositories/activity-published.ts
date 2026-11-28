import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

export function activityPublished(settings: SQLWrapper): SQL {
  return sql`(${settings} -> 'published') is distinct from 'false'::jsonb`;
}
