import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

export function idsParam(ids: readonly string[]): SQL {
  return sql`${sql.param(ids)}::text[]`;
}

export function namedPeople(people: readonly string[]): SQL {
  return sql`unnest(${idsParam(people)}) with ordinality as named(org_user_id, position)`;
}

export function namedPerson(orgUserId: AnyPgColumn): SQL {
  return sql`named.org_user_id = ${orgUserId}`;
}

export const namedPosition = sql`named.position`;
