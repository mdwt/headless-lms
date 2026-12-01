import { sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { EventAnalytics, EventAttendeeSource, Page } from "@headless-lms/core/types";
import type { EventAttendeeRow } from "@headless-lms/core/reporting/events";
import { oneOf } from "./grant-covers.js";

function attendance(orgId: string, eventIds: string[]): SQL {
  return sql`
    select ca.content_id, ca.org_user_id,
      max(case when e.content_id is not null then e.source end) as direct_source,
      min(case when e.content_id is not null then ca.granted_at end) as direct_at,
      min(ca.granted_at) as any_at
    from content_access ca
    join entitlements e on e.org_id = ca.org_id and e.id = ca.entitlement_id
    where ca.org_id = ${orgId} and ${oneOf(sql`ca.content_id`, eventIds)}
    group by ca.content_id, ca.org_user_id
  `;
}

const SOURCE = sql`case
  when a.direct_source in ('self', 'automation') then a.direct_source
  when a.direct_source is not null then 'manual'
  else 'bundle'
end`;

export async function eventAttendeePage(
  db: NodePgDatabase,
  orgId: string,
  eventId: string,
  page: { page: number; pageSize: number },
): Promise<Page<EventAttendeeRow>> {
  const result = await db.execute(sql`
    with a as (${attendance(orgId, [eventId])})
    select a.org_user_id,
      ${SOURCE} as source,
      coalesce(a.direct_at, a.any_at) as granted_at,
      count(*) over () as total
    from a
    join org_users ou on ou.org_id = ${orgId} and ou.id = a.org_user_id
    order by coalesce(a.direct_at, a.any_at), a.org_user_id
    limit ${page.pageSize}
    offset ${(page.page - 1) * page.pageSize}
  `);
  const rows = result.rows as {
    org_user_id: string;
    source: EventAttendeeSource;
    granted_at: Date | string;
    total: string | number;
  }[];
  const total =
    rows.length > 0 || page.page === 1
      ? Number(rows[0]?.total ?? 0)
      : await eventAttendeeCount(db, orgId, eventId);
  return {
    rows: rows.map((row) => ({
      orgUserId: row.org_user_id,
      source: row.source,
      grantedAt: new Date(row.granted_at),
    })),
    total,
    page: page.page,
    pageSize: page.pageSize,
  };
}

async function eventAttendeeCount(
  db: NodePgDatabase,
  orgId: string,
  eventId: string,
): Promise<number> {
  const result = await db.execute(sql`
    select count(distinct ca.org_user_id) as total
    from content_access ca
    where ca.org_id = ${orgId} and ca.content_id = ${eventId}
  `);
  return Number((result.rows[0] as { total: string | number } | undefined)?.total ?? 0);
}

export async function eventAnalyticsFigures(
  db: NodePgDatabase,
  orgId: string,
  eventId: string,
  startsAt: Date,
): Promise<Omit<EventAnalytics, "capacity">> {
  const [sources, revoked, overTime] = await Promise.all([
    db.execute(sql`
      with a as (${attendance(orgId, [eventId])})
      select ${SOURCE} as source, count(*) as count from a group by 1
    `),
    db.execute(sql`
      select count(*) as count from entitlements e
      where e.org_id = ${orgId} and e.content_id = ${eventId} and e.status = 'revoked'
    `),
    db.execute(sql`
      select to_char((e.granted_at at time zone 'utc')::date, 'YYYY-MM-DD') as date,
        count(*) as count
      from entitlements e
      where e.org_id = ${orgId}
        and e.content_id = ${eventId}
        and e.status = 'active'
        and (e.expires_at is null or e.expires_at > now())
        and e.granted_at < ${startsAt}
      group by 1
      order by 1
    `),
  ]);
  const bySource = { self: 0, manual: 0, automation: 0, bundle: 0 };
  for (const row of sources.rows as { source: EventAttendeeSource; count: string | number }[]) {
    bySource[row.source] = Number(row.count);
  }
  return {
    attendees: bySource.self + bySource.manual + bySource.automation + bySource.bundle,
    bySource,
    revoked: Number((revoked.rows[0] as { count: string | number } | undefined)?.count ?? 0),
    grantsOverTime: (overTime.rows as { date: string; count: string | number }[]).map((row) => ({
      date: row.date,
      count: Number(row.count),
    })),
  };
}

export async function upcomingEventCount(db: NodePgDatabase, orgId: string): Promise<number> {
  const result = await db.execute(sql`
    select count(*) as total from events ev
    where ev.org_id = ${orgId} and ev.status = 'published' and ev.ends_at > now()
  `);
  return Number((result.rows[0] as { total: string | number } | undefined)?.total ?? 0);
}
