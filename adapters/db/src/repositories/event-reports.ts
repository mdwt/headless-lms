import { sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { MemberEventsQuery, Page } from "@headless-lms/core/types";
import { eventSettingsDefaults } from "@headless-lms/core/schemas";
import type { EventFaces, EventReader } from "@headless-lms/core/reporting/events";
import { oneOf } from "./grant-covers.js";
import { SETTINGS_NAMESPACE } from "./content.js";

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

export async function eventFacesFor(
  db: NodePgDatabase,
  orgId: string,
  eventIds: string[],
  limit: number,
): Promise<Record<string, EventFaces>> {
  const faces: Record<string, EventFaces> = Object.fromEntries(
    eventIds.map((id) => [id, { total: 0, rows: [] }]),
  );
  if (eventIds.length === 0) {
    return faces;
  }
  const result = await db.execute(sql`
    with a as (${attendance(orgId, eventIds)}),
    ranked as (
      select a.content_id, a.org_user_id,
        row_number() over (
          partition by a.content_id
          order by coalesce(a.direct_at, a.any_at), a.org_user_id
        ) as position,
        count(*) over (partition by a.content_id) as total
      from a
      join org_users ou on ou.org_id = ${orgId} and ou.id = a.org_user_id
    )
    select content_id, org_user_id, total
    from ranked
    where position <= ${limit}
    order by content_id, position
  `);
  for (const row of result.rows as {
    content_id: string;
    org_user_id: string;
    total: string | number;
  }[]) {
    const entry = faces[row.content_id];
    if (!entry) {
      continue;
    }
    entry.total = Number(row.total);
    entry.rows.push({ orgUserId: row.org_user_id });
  }
  return faces;
}

export async function directEventGrantIds(
  db: NodePgDatabase,
  orgId: string,
  orgUserId: string,
  eventIds: string[],
): Promise<string[]> {
  const result = await db.execute(sql`
    select distinct e.content_id from entitlements e
    where e.org_id = ${orgId}
      and e.org_user_id = ${orgUserId}
      and ${oneOf(sql`e.content_id`, eventIds)}
      and e.status = 'active'
      and (e.expires_at is null or e.expires_at > now())
  `);
  return (result.rows as { content_id: string }[]).map((row) => row.content_id);
}

export async function memberEventIds(
  db: NodePgDatabase,
  orgId: string,
  query: MemberEventsQuery,
  reader: EventReader,
  now: Date,
): Promise<Page<string>> {
  const attends = sql`exists (
    select 1 from content_access ca
    where ca.org_id = ev.org_id and ca.content_id = ev.id and ca.org_user_id = ${reader.orgUserId}
  )`;
  const sees = reader.readAll
    ? sql`true`
    : sql`(
        ${oneOf(sql`ev.id`, reader.readIds)}
        or (ev.status = 'published' and coalesce(s.value ->> 'type', ${eventSettingsDefaults.type}) = 'public')
        or ${attends}
      )`;
  const past = query.when === "past";
  const where = sql`
    ev.org_id = ${orgId}
    and ev.status in ('published', 'canceled')
    and ${sees}
    and ${query.attending ? attends : sql`true`}
    and ${past ? sql`ev.ends_at <= ${now}` : sql`ev.ends_at > ${now}`}
  `;
  const from = sql`
    from events ev
    left join settings s on s.org_id = ev.org_id and s.namespace = ${SETTINGS_NAMESPACE} and s.scope_id = ev.id
  `;
  const order = past ? sql`ev.starts_at desc, ev.id desc` : sql`ev.starts_at asc, ev.id asc`;
  const [rows, totals] = await Promise.all([
    db.execute(sql`
      select ev.id ${from} where ${where} order by ${order}
      limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}
    `),
    db.execute(sql`select count(*) as total ${from} where ${where}`),
  ]);
  return {
    rows: (rows.rows as { id: string }[]).map((row) => row.id),
    total: Number((totals.rows[0] as { total: string | number } | undefined)?.total ?? 0),
    page: query.page,
    pageSize: query.pageSize,
  };
}
