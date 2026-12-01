import { sql, type SQL } from "drizzle-orm";

export function subscriptionIsActive(subscription: SQL): SQL {
  return sql`not (
    ${subscription}.state = 'muted'
    and ${subscription}.muted_until is not null
    and ${subscription}.muted_until <= now()
  )`;
}
