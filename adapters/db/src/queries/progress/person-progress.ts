import { sql } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { PersonProgress } from "@headless-lms/core/types";
import { openItems } from "../access.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../organizations/sql.js";
import { courseProgressOf, type CourseProgressRecord } from "./sql.js";

type PersonProgressRecord = {
  found: boolean;
  enrolled: number;
  started: number;
  completed: number;
  avg_progress: number;
  course_id: string | null;
  title: string | null;
} & { [Field in keyof CourseProgressRecord]: CourseProgressRecord[Field] | null };

export async function getPersonProgress(
  db: QueryDb,
  orgUserId: string,
  scope: QueryScope,
): Promise<PersonProgress> {
  const orgId = sql`${scope.orgId}`;
  const result = await db.execute<PersonProgressRecord>(sql`
    with person as (
      select ou.id from org_users ou where ou.org_id = ${orgId} and ou.id = ${orgUserId}
    ),
    held as (
      select distinct c.id as course_id, c.title
      from ${openItems(orgId)} oi
      join courses c on c.org_id = oi.org_id and c.id = oi.content_id
      where oi.org_user_id = ${orgUserId}
    ),
    course_row as (
      select h.course_id, h.title,
        p.total_activities, p.completed_activities, p.progress,
        p.started_at, p.last_activity_at, p.completed_at
      from held h
      cross join lateral ${courseProgressOf(orgId, sql`${orgUserId}`, sql`h.course_id`)} p
    )
    select totals.found, totals.enrolled, totals.started, totals.completed, totals.avg_progress,
      r.course_id, r.title, r.total_activities, r.completed_activities, r.progress,
      r.started_at, r.last_activity_at, r.completed_at
    from (
      select exists (select 1 from person) as found,
        count(*)::int as enrolled,
        (count(*) filter (where cr.started_at is not null))::int as started,
        (count(*) filter (where cr.completed_at is not null))::int as completed,
        coalesce(round(avg(cr.progress)), 0)::int as avg_progress
      from course_row cr
    ) totals
    left join course_row r on true
    order by r.title, r.course_id
  `);
  const [first] = result.rows;
  if (!first?.found) {
    throw new NotFoundError("Person", orgUserId);
  }
  return {
    orgUserId,
    enrolled: first.enrolled,
    started: first.started,
    completed: first.completed,
    avgProgress: first.avg_progress,
    courses: result.rows.flatMap((row) =>
      row.course_id === null ||
      row.title === null ||
      row.total_activities === null ||
      row.completed_activities === null ||
      row.progress === null
        ? []
        : [
            {
              courseId: row.course_id,
              title: row.title,
              totalActivities: row.total_activities,
              completedActivities: row.completed_activities,
              progress: row.progress,
              startedAt: toDate(row.started_at),
              lastActivityAt: toDate(row.last_activity_at),
              completedAt: toDate(row.completed_at),
            },
          ],
    ),
  };
}
