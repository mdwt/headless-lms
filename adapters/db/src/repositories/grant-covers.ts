import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { entitlements } from "../schema/entitlements.js";

export function grantUnexpired(
  expiresAt: SQLWrapper = entitlements.expiresAt,
  at: SQL = sql`now()`,
): SQL {
  return sql`(${expiresAt} is null or ${expiresAt} > ${at})`;
}

export function grantExpired(
  expiresAt: SQLWrapper = entitlements.expiresAt,
  at: SQL = sql`now()`,
): SQL {
  return sql`(${expiresAt} is not null and ${expiresAt} <= ${at})`;
}

export function grantIsActive(row: typeof entitlements = entitlements, at?: SQL): SQL {
  return sql`(${row.status} = 'active' and ${grantUnexpired(row.expiresAt, at)})`;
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
