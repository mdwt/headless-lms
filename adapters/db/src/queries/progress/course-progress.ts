import { sql } from "drizzle-orm";
import type { OwnProgressScope } from "@headless-lms/core/progress";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type {
  ActivityProgressStatus,
  CourseProgress,
  JsonValue,
} from "@headless-lms/core/types";
import { holdsActiveGrant } from "../access.js";
import type { QueryDb } from "../db.js";
import { toDate } from "../organizations/sql.js";
import {
  countsTowardCourseProgress,
  courseProgressOf,
  type CourseProgressRecord,
} from "./sql.js";

type ProgressRecord = CourseProgressRecord & {
  found: boolean;
  activity_id: string | null;
  module_id: string | null;
  status: ActivityProgressStatus | null;
  activity_started_at: Date | string | null;
  activity_completed_at: Date | string | null;
  position: JsonValue | null;
};

export async function getCourseProgress(
  db: QueryDb,
  courseId: string,
  scope: OwnProgressScope,
): Promise<CourseProgress> {
  const orgId = sql`${scope.orgId}`;
  const viewerId = sql`${scope.viewerId}`;
  const opens = scope.readsCourse
    ? sql`true`
    : sql`(c.status = 'published' and ${holdsActiveGrant(orgId, viewerId, sql`c.id`)})`;
  const result = await db.execute<ProgressRecord>(sql`
    with course as (
      select c.id from courses c
      where c.org_id = ${orgId} and c.id = ${courseId} and ${opens}
    ),
    lesson as (
      select a.id as activity_id, a.module_id, m.seq as module_seq, a.seq,
        case
          when r.id is null then 'not-started'
          when r.completed_at is not null then 'completed'
          else 'in-progress'
        end as status,
        r.started_at, r.completed_at, r.position
      from course
      join activities a on a.org_id = ${orgId} and a.course_id = course.id
      join modules m on m.org_id = a.org_id and m.id = a.module_id
      left join progress_records r
        on r.org_id = a.org_id
        and r.org_user_id = ${viewerId}
        and r.target_type = 'activity'
        and r.target_id = a.id
      where ${countsTowardCourseProgress(sql`a`)}
    )
    select seen.found,
      summary.total_activities, summary.completed_activities, summary.progress,
      summary.started_at, summary.last_activity_at, summary.completed_at,
      lesson.activity_id, lesson.module_id, lesson.status,
      lesson.started_at as activity_started_at,
      lesson.completed_at as activity_completed_at,
      lesson.position
    from (select exists (select 1 from course) as found) seen
    cross join lateral ${courseProgressOf(orgId, viewerId, sql`${courseId}`)} summary
    left join lesson on true
    order by lesson.module_seq, lesson.seq, lesson.activity_id
  `);
  const [first] = result.rows;
  if (!first?.found) {
    throw new NotFoundError("Course", courseId);
  }
  return {
    courseId,
    totalActivities: first.total_activities,
    completedActivities: first.completed_activities,
    progress: first.progress,
    startedAt: toDate(first.started_at),
    lastActivityAt: toDate(first.last_activity_at),
    completedAt: toDate(first.completed_at),
    activities: result.rows.flatMap((row) =>
      row.activity_id === null || row.module_id === null || row.status === null
        ? []
        : [
            {
              activityId: row.activity_id,
              moduleId: row.module_id,
              status: row.status,
              startedAt: toDate(row.activity_started_at),
              completedAt: toDate(row.activity_completed_at),
              position: row.position,
            },
          ],
    ),
  };
}
