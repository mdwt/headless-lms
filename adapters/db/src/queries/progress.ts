import type { OwnProgressScope, ProgressQueries } from "@headless-lms/core/progress";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  CourseAnalytics,
  CourseProgress,
  MemberProgressSummary,
  PersonProgress,
} from "@headless-lms/core/types";
import type { QueryDb } from "./db.js";
import { getCourseAnalytics } from "./progress/course-analytics.js";
import { getCourseProgress } from "./progress/course-progress.js";
import { getMemberProgressSummary } from "./progress/member-progress-summary.js";
import { getPersonProgress } from "./progress/person-progress.js";
import { translateDbErrors } from "../sql/pg-errors.js";

export class DrizzleProgressQueries implements ProgressQueries {
  constructor(private readonly db: QueryDb) {}

  getCourseProgress(courseId: string, scope: OwnProgressScope): Promise<CourseProgress> {
    return getCourseProgress(this.db, courseId, scope);
  }

  getMemberProgressSummary(scope: QueryScope): Promise<MemberProgressSummary> {
    return getMemberProgressSummary(this.db, scope);
  }

  getPersonProgress(orgUserId: string, scope: QueryScope): Promise<PersonProgress> {
    return getPersonProgress(this.db, orgUserId, scope);
  }

  getCourseAnalytics(courseId: string, scope: QueryScope): Promise<CourseAnalytics> {
    return getCourseAnalytics(this.db, courseId, scope);
  }
}

translateDbErrors(DrizzleProgressQueries);
