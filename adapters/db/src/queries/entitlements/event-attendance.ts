import { sql, type SQL } from "drizzle-orm";
import type { EventAttendeeSource } from "@headless-lms/core/types";
import { openItems } from "../access.js";

export function eventAttendance(orgId: SQL, eventId: SQL): SQL {
  return sql`(
    select ea_open.org_user_id,
      max(ea_open.source) filter (where ea_open.direct) as direct_source,
      coalesce(
        min(ea_open.granted_at) filter (where ea_open.direct),
        min(ea_open.granted_at)
      ) as granted_at
    from ${openItems(orgId)} ea_open
    join events ea_event on ea_event.org_id = ea_open.org_id and ea_event.id = ea_open.content_id
    where ea_open.content_id = ${eventId}
    group by ea_open.org_user_id
  )`;
}

export function attendeeSource(directSource: SQL): SQL<EventAttendeeSource> {
  return sql<EventAttendeeSource>`case
    when ${directSource} in ('self', 'automation') then ${directSource}
    when ${directSource} is not null then 'manual'
    else 'bundle'
  end`;
}
