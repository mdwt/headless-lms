import { sql, type SQL } from "drizzle-orm";

export function idsParam(ids: readonly string[]): SQL {
  return sql`${sql.param(ids)}::text[]`;
}
