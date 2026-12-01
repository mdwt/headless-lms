import { sql } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { EventAnalytics } from "@headless-lms/core/types";
import { grantIsActive } from "../access.js";
import type { QueryDb } from "../db.js";
import { attendeeSource, eventAttendance } from "./event-attendance.js";

type EventAnalyticsRecord = {
  found: boolean;
  attendees: number;
  by_self: number;
  by_manual: number;
  by_automation: number;
  by_bundle: number;
  revoked: number;
  date: string | null;
  count: number | null;
};

export async function getEventAnalytics(
  db: QueryDb,
  eventId: string,
  scope: QueryScope,
): Promise<EventAnalytics> {
  const orgId = sql`${scope.orgId}`;
  const result = await db.execute<EventAnalyticsRecord>(sql`
    with event as (
      select ev.id, ev.starts_at from events ev where ev.org_id = ${orgId} and ev.id = ${eventId}
    ),
    attendee as (
      select ${attendeeSource(sql`a.direct_source`)} as source
      from ${eventAttendance(orgId, sql`${eventId}`)} a
    ),
    day as (
      select to_char((e.granted_at at time zone 'utc')::date, 'YYYY-MM-DD') as date,
        count(*)::int as count
      from entitlements e
      join event on event.id = e.content_id
      where e.org_id = ${orgId}
        and ${grantIsActive(sql`e`)}
        and e.granted_at < event.starts_at
      group by 1
    )
    select seen.found, figures.attendees, figures.by_self, figures.by_manual,
      figures.by_automation, figures.by_bundle, figures.revoked, day.date, day.count
    from (select exists (select 1 from event) as found) seen
    cross join (
      select count(*)::int as attendees,
        (count(*) filter (where a.source = 'self'))::int as by_self,
        (count(*) filter (where a.source = 'manual'))::int as by_manual,
        (count(*) filter (where a.source = 'automation'))::int as by_automation,
        (count(*) filter (where a.source = 'bundle'))::int as by_bundle,
        (
          select count(*)::int from entitlements e
          where e.org_id = ${orgId} and e.content_id = ${eventId} and e.status = 'revoked'
        ) as revoked
      from attendee a
    ) figures
    left join day on true
    order by day.date
  `);
  const [first] = result.rows;
  if (!first?.found) {
    throw new NotFoundError("Event", eventId);
  }
  return {
    eventId,
    attendees: first.attendees,
    bySource: {
      self: first.by_self,
      manual: first.by_manual,
      automation: first.by_automation,
      bundle: first.by_bundle,
    },
    revoked: first.revoked,
    grantsOverTime: result.rows.flatMap((row) =>
      row.date === null || row.count === null ? [] : [{ date: row.date, count: row.count }],
    ),
  };
}
