import { scopeOf, type QueryAccess, type QueryScope } from '../shared/queries.js';
import type {
  CourseAnalytics,
  CourseProgress,
  MemberProgressSummary,
  PersonProgress,
} from '../types/index.js';

export interface OwnProgressScope extends QueryScope {
  readsCourse: boolean;
}

export interface ProgressQueries {
  getCourseProgress(courseId: string, scope: OwnProgressScope): Promise<CourseProgress>;
  getMemberProgressSummary(scope: QueryScope): Promise<MemberProgressSummary>;
  getPersonProgress(orgUserId: string, scope: QueryScope): Promise<PersonProgress>;
  getCourseAnalytics(courseId: string, scope: QueryScope): Promise<CourseAnalytics>;
}

export const progressQueryAccess: QueryAccess<ProgressQueries> = {
  getCourseProgress: (actor, courseId) => ({
    ...scopeOf(actor),
    readsCourse: actor.permissions.has('courses:read', courseId),
  }),
  getMemberProgressSummary: (actor) => scopeOf(actor),
  getPersonProgress: (actor) => {
    actor.permissions.require('people:read');
    return scopeOf(actor);
  },
  getCourseAnalytics: (actor, courseId) => {
    actor.permissions.require('progress:read', courseId);
    return scopeOf(actor);
  },
};
