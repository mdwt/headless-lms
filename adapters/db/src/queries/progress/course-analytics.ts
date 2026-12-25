import { sql } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { CourseAnalytics } from "@headless-lms/core/types";
import { openItemsOf } from "../access.js";
import type { QueryDb } from "../db.js";
import { activityIsPublished, courseProgressPercent } from "./sql.js";

type AnalyticsRecord = {
  found: boolean;
  enrolled: number;
  started: number;
  completed: number;
  avg_progress: number;
  activity_id: string | null;
  title: string | null;
  module_id: string | null;
  module_title: string | null;
  activity_started: number | null;
  activity_completed: number | null;
};

export async function getCourseAnalytics(
  db: QueryDb,
  courseId: string,
  scope: QueryScope,
): Promise<CourseAnalytics> {
  const orgId = sql`${scope.orgId}`;
  const result = await db.execute<AnalyticsRecord>(sql`
    with course as (
      select c.id from courses c where c.org_id = ${orgId} and c.id = ${courseId}
    ),
    cohort as (
      select distinct oi.org_user_id
      from ${openItemsOf(orgId, sql`${courseId}`)} oi
      join course on course.id = oi.content_id
    ),
    lesson as (
      select a.id from activities a
      where a.org_id = ${orgId} and a.course_id = ${courseId} and ${activityIsPublished(sql`a`)}
    ),
    lesson_record as (
      select r.org_user_id,
        (count(*) filter (where r.completed_at is not null))::int as completed,
        min(r.started_at) as started_at
      from progress_records r
      where r.org_id = ${orgId}
        and r.target_type = 'activity'
        and r.target_id in (select id from lesson)
        and r.org_user_id in (select org_user_id from cohort)
      group by r.org_user_id
    ),
    learner as (
      select ${courseProgressPercent(sql`coalesce(lr.completed, 0)`, sql`(select count(*)::int from lesson)`)} as progress,
        lr.started_at, finished.completed_at
      from cohort
      left join lesson_record lr on lr.org_user_id = cohort.org_user_id
      left join progress_records finished
        on finished.org_id = ${orgId}
        and finished.org_user_id = cohort.org_user_id
        and finished.target_type = 'course'
        and finished.target_id = ${courseId}
    ),
    funnel as (
      select a.id as activity_id, coalesce(a.settings ->> 'title', '') as title,
        m.id as module_id, m.title as module_title, m.seq as module_seq, a.seq,
        engaged.started, engaged.completed
      from course
      join activities a on a.org_id = ${orgId} and a.course_id = course.id
      join modules m on m.org_id = a.org_id and m.id = a.module_id
      cross join lateral (
        select count(*)::int as started,
          (count(*) filter (where r.completed_at is not null))::int as completed
        from progress_records r
        join cohort on cohort.org_user_id = r.org_user_id
        where r.org_id = a.org_id and r.target_type = 'activity' and r.target_id = a.id
      ) engaged
      where ${activityIsPublished(sql`a`)}
    )
    select seen.found, totals.enrolled, totals.started, totals.completed, totals.avg_progress,
      f.activity_id, f.title, f.module_id, f.module_title,
      f.started as activity_started, f.completed as activity_completed
    from (select exists (select 1 from course) as found) seen
    cross join (
      select count(*)::int as enrolled,
        (count(*) filter (where l.started_at is not null))::int as started,
        (count(*) filter (where l.completed_at is not null))::int as completed,
        coalesce(round(avg(l.progress)), 0)::int as avg_progress
      from learner l
    ) totals
    left join funnel f on true
    order by f.module_seq, f.seq, f.activity_id
  `);
  const [first] = result.rows;
  if (!first?.found) {
    throw new NotFoundError("Course", courseId);
  }
  return {
    courseId,
    enrolled: first.enrolled,
    started: first.started,
    completed: first.completed,
    avgProgress: first.avg_progress,
    activities: result.rows.flatMap((row) =>
      row.activity_id === null ||
      row.title === null ||
      row.module_id === null ||
      row.module_title === null ||
      row.activity_started === null ||
      row.activity_completed === null
        ? []
        : [
            {
              activityId: row.activity_id,
              title: row.title,
              moduleId: row.module_id,
              moduleTitle: row.module_title,
              started: row.activity_started,
              completed: row.activity_completed,
            },
          ],
    ),
  };
}
