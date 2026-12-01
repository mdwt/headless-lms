import { sql } from "drizzle-orm";
import { UNNAMED_MEMBER } from "@headless-lms/core/identity";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  EventAttendee,
  EventAttendeeSource,
  EventAttendeesQuery,
  Page,
} from "@headless-lms/core/types";
import type { QueryDb } from "../db.js";
import { personCtes } from "../organizations/sql.js";
import { toDate } from "../../sql/values.js";
import { pageBounds, toPage, type Counted } from "../page.js";
import { attendeeSource, eventAttendance } from "./event-attendance.js";
import type { EntitlementsQueryPorts } from "../entitlements.js";

type AttendeeRecord = Counted & {
  found: boolean;
  org_user_id: string;
  name: string;
  email: string | null;
  image_asset_id: string | null;
  source: EventAttendeeSource;
  granted_at: Date | string;
};

export async function listEventAttendees(
  db: QueryDb,
  ports: EntitlementsQueryPorts,
  eventId: string,
  query: EventAttendeesQuery,
  scope: QueryScope,
): Promise<Page<EventAttendee>> {
  const orgId = scope.orgId;
  const result = await db.execute<AttendeeRecord>(sql`
    with ${personCtes(orgId)},
    attendee as (
      select a.org_user_id, a.direct_source, a.granted_at
      from ${eventAttendance(sql`${orgId}`, sql`${eventId}`)} a
    ),
    paged as (
      select a.*,
        (row_number() over (order by a.granted_at, a.org_user_id))::int as ordinal
      from attendee a
      order by ordinal
      ${pageBounds(query)}
    )
    select counted.total, counted.found, paged.ordinal as position,
      paged.org_user_id,
      coalesce(
        nullif(btrim(p.display_name), ''),
        nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''),
        ${UNNAMED_MEMBER}
      ) as name,
      p.email,
      p.image_asset_id,
      ${attendeeSource(sql`paged.direct_source`)} as source,
      paged.granted_at
    from (
      select count(*)::int as total,
        exists (
          select 1 from events found where found.org_id = ${orgId} and found.id = ${eventId}
        ) as found
      from attendee
    ) counted
    left join paged on true
    left join person p on p.id = paged.org_user_id
    order by paged.ordinal
  `);
  if (!result.rows[0]?.found) {
    throw new NotFoundError("Event", eventId);
  }
  return toPage(result.rows, query, (row) => ({
    orgUserId: row.org_user_id,
    name: row.name,
    email: row.email,
    avatarUrl: row.image_asset_id
      ? ports.fileUrls.publicImage(orgId, row.org_user_id, row.image_asset_id)
      : null,
    source: row.source,
    grantedAt: toDate(row.granted_at),
  }));
}
