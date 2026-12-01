import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { entitlements } from "../schema/entitlements.js";

export interface GrantColumns {
  status: SQLWrapper;
  expiresAt: SQLWrapper;
}

export function grantExpired(
  expiresAt: SQLWrapper = entitlements.expiresAt,
  at: SQL = sql`now()`,
): SQL {
  return sql`(${expiresAt} is not null and ${expiresAt} <= ${at})`;
}

export function grantIsActive(grant: GrantColumns = entitlements, at?: SQL): SQL {
  return sql`(${grant.status} = 'active' and not ${grantExpired(grant.expiresAt, at)})`;
}

export function oneOf(column: SQL, ids: readonly string[]): SQL {
  if (ids.length === 0) {
    return sql`false`;
  }
  return sql`${column} in (${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )})`;
}
