import { sql, type SQL } from "drizzle-orm";
import type { CourseProgressState } from "@headless-lms/core/types";

export function activityIsPublished(activity: SQL): SQL {
  return sql`((${activity}.settings -> 'published') is distinct from 'false'::jsonb)`;
}

export function courseProgressPercent(completed: SQL, total: SQL): SQL<number> {
  return sql<number>`case
    when ${total} = 0 then 0
    else round(least(${completed}::numeric / ${total}, 1) * 100)::int
  end`;
}

export type CourseProgressRecord = {
  total_activities: number;
  completed_activities: number;
  started_activities: number;
  progress: number;
  started_at: Date | string | null;
  last_activity_at: Date | string | null;
  completed_at: Date | string | null;
};

export function courseProgressOf(orgId: SQL, orgUserId: SQL, courseId: SQL): SQL {
  return sql`(
    select cp_lesson.total_activities, cp_lesson.completed_activities,
      cp_lesson.started_activities,
      ${courseProgressPercent(sql`cp_lesson.completed_activities`, sql`cp_lesson.total_activities`)} as progress,
      cp_lesson.started_at, cp_lesson.last_activity_at,
      (
        select cp_course.completed_at from progress_records cp_course
        where cp_course.org_id = ${orgId}
          and cp_course.org_user_id = ${orgUserId}
          and cp_course.target_type = 'course'
          and cp_course.target_id = ${courseId}
      ) as completed_at
    from (
      select count(*)::int as total_activities,
        (count(*) filter (where cp_record.completed_at is not null))::int as completed_activities,
        (count(*) filter (
          where cp_record.id is not null and cp_record.completed_at is null
        ))::int as started_activities,
        min(cp_record.started_at) as started_at,
        max(cp_record.updated_at) as last_activity_at
      from activities cp_activity
      left join progress_records cp_record
        on cp_record.org_id = cp_activity.org_id
        and cp_record.org_user_id = ${orgUserId}
        and cp_record.target_type = 'activity'
        and cp_record.target_id = cp_activity.id
      where cp_activity.org_id = ${orgId}
        and cp_activity.course_id = ${courseId}
        and ${activityIsPublished(sql`cp_activity`)}
    ) cp_lesson
  )`;
}

export function courseProgressStates(progress: SQL): Record<CourseProgressState, SQL> {
  return {
    completed: sql`${progress}.progress >= 100`,
    not_started: sql`(${progress}.progress < 100 and ${progress}.completed_activities = 0 and ${progress}.started_activities = 0)`,
    in_progress: sql`(${progress}.progress < 100 and (${progress}.completed_activities > 0 or ${progress}.started_activities > 0))`,
  };
}
