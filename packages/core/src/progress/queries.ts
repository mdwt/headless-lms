import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type { CourseAnalytics, CourseProgress, PersonProgress } from '../types/index.js';

export interface OwnProgressScope extends QueryScope {
  readsCourse: boolean;
}

export interface ProgressQueries {
  getCourseProgress(courseId: string, scope: OwnProgressScope): Promise<CourseProgress>;
  getPersonProgress(orgUserId: string, scope: QueryScope): Promise<PersonProgress>;
  getCourseAnalytics(courseId: string, scope: QueryScope): Promise<CourseAnalytics>;
}

function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

export const progressQueryAccess: QueryAccess<ProgressQueries> = {
  getCourseProgress: (actor, courseId) => ({
    ...scopeOf(actor),
    readsCourse: actor.permissions.has('courses:read', courseId),
  }),
  getPersonProgress: (actor) => {
    actor.permissions.require('people:read');
    return scopeOf(actor);
  },
  getCourseAnalytics: (actor, courseId) => {
    actor.permissions.require('progress:read', courseId);
    return scopeOf(actor);
  },
};
