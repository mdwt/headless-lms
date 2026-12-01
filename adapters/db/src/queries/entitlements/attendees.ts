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
import { openItems } from "../access.js";
import type { QueryDb } from "../db.js";
import { personCtes, toDate } from "../organizations/sql.js";
import { pageBounds, toPage, type Counted } from "../page.js";
import type { EntitlementsQueryPorts } from "./grants.js";

type AttendeeRecord = Counted & {
  found: boolean;
  org_user_id: string;
  name: string;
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
      select oi.org_user_id,
        max(oi.source) filter (where oi.direct) as direct_source,
        coalesce(min(oi.granted_at) filter (where oi.direct), min(oi.granted_at)) as granted_at
      from ${openItems(sql`${orgId}`)} oi
      join events ev on ev.org_id = oi.org_id and ev.id = oi.content_id
      where oi.content_id = ${eventId}
      group by oi.org_user_id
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
      p.image_asset_id,
      case
        when paged.direct_source in ('self', 'automation') then paged.direct_source
        when paged.direct_source is not null then 'manual'
        else 'bundle'
      end as source,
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
    avatarUrl: row.image_asset_id
      ? ports.fileUrls.publicImage(orgId, row.org_user_id, row.image_asset_id)
      : null,
    source: row.source,
    grantedAt: toDate(row.granted_at),
  }));
}
