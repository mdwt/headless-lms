import { sql } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { EnrollmentSeriesScope } from "@headless-lms/core/entitlements";
import type { EnrollmentPoint, EnrollmentSeriesQuery } from "@headless-lms/core/types";
import { grantOpens } from "../access.js";
import type { QueryDb } from "../db.js";
import { textArray } from "../organizations/sql.js";

type PointRecord = {
  date: string;
  count: number;
  found: boolean;
};

export async function listEnrollmentSeries(
  db: QueryDb,
  query: EnrollmentSeriesQuery,
  scope: EnrollmentSeriesScope,
): Promise<EnrollmentPoint[]> {
  const orgId = scope.orgId;
  const contentId = query.contentId;
  const result = await db.execute<PointRecord>(sql`
    select to_char(d.day, 'YYYY-MM-DD') as date, count(e.id)::int as count, item.found
    from generate_series(
      (now() at time zone 'utc')::date - (${query.days}::int - 1),
      (now() at time zone 'utc')::date,
      interval '1 day'
    ) as d(day)
    cross join (
      select ${
        contentId === undefined
          ? sql`true`
          : sql`exists (
              select 1 from content_items ci
              where ci.org_id = ${orgId}
                and ci.id = ${contentId}
                ${scope.types === "all" ? sql`` : sql`and ci.type = any(${textArray(scope.types)})`}
            )`
      } as found
    ) item
    left join entitlements e
      on e.org_id = ${orgId}
      and (e.granted_at at time zone 'utc')::date = d.day::date
      ${contentId === undefined ? sql`` : sql`and ${grantOpens(sql`e`, sql`${contentId}`)}`}
    group by d.day, item.found
    order by d.day
  `);
  if (contentId !== undefined && !result.rows[0]?.found) {
    throw new NotFoundError("Content", contentId);
  }
  return result.rows.map((row) => ({ date: row.date, count: row.count }));
}
