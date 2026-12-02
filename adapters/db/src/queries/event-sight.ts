import { sql, type SQL } from "drizzle-orm";
import { eventSettingsDefaults } from "@headless-lms/core/schemas";
import type { EventType } from "@headless-lms/core/types";

export function eventTypeOf(settings: SQL): SQL<EventType> {
  return sql<EventType>`coalesce(${settings}.value ->> 'type', ${eventSettingsDefaults.type})`;
}

export function eventSeen(status: SQL, type: SQL, reads: SQL, attending: SQL): SQL {
  return sql`(
    ${reads}
    or (${attending} and ${status} in ('published', 'canceled'))
    or (${status} = 'published' and ${type} = 'public')
  )`;
}
