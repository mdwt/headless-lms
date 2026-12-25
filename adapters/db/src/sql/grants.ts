import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

export interface GrantColumns {
  status: SQLWrapper;
  expiresAt: SQLWrapper;
}

export function grantExpired(expiresAt: SQLWrapper, at: SQL = sql`now()`): SQL {
  return sql`(${expiresAt} is not null and ${expiresAt} <= ${at})`;
}

export function grantIsActive(grant: GrantColumns, at?: SQL): SQL {
  return sql`(${grant.status} = 'active' and not ${grantExpired(grant.expiresAt, at)})`;
}

export function grantAliasIsActive(alias: SQL): SQL {
  return grantIsActive({ status: sql`${alias}.status`, expiresAt: sql`${alias}.expires_at` });
}
