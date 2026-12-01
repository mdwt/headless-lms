import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import type { PermissionReach, QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  CommunityMemberListItem,
  CommunityMembersQuery,
  CourseLearnersPage,
  CourseLearnersQuery,
  ContentType,
  EnrollmentPoint,
  EnrollmentSeriesQuery,
  EntitlementListItem,
  EntitlementsQuery,
  EventAnalytics,
  EventAttendee,
  EventAttendeesQuery,
  Page,
  Permission,
  SpaceMemberDetail,
  SpaceMembersPage,
  SpaceMembersQuery,
} from '../types/index.js';

export interface GrantsScope extends QueryScope {
  everyGrant: boolean;
  people: boolean;
  course: string | null;
}

export interface GrantScope extends QueryScope {
  everyGrant: boolean;
  people: boolean;
  events: PermissionReach;
  courses: PermissionReach;
}

export interface EnrollmentSeriesScope extends QueryScope {
  types: ContentType[] | 'all';
}

export interface CommunityPeopleScope extends QueryScope {
  reads: PermissionReach;
  moderates: PermissionReach;
  people: boolean;
}

export interface EntitlementsQueries {
  listGrants(query: EntitlementsQuery, scope: GrantsScope): Promise<Page<EntitlementListItem>>;
  getGrant(grantId: string, scope: GrantScope): Promise<EntitlementListItem>;
  listEventAttendees(
    eventId: string,
    query: EventAttendeesQuery,
    scope: QueryScope,
  ): Promise<Page<EventAttendee>>;
  listCourseLearners(
    courseId: string,
    query: CourseLearnersQuery,
    scope: QueryScope,
  ): Promise<CourseLearnersPage>;
  listEnrollmentSeries(
    query: EnrollmentSeriesQuery,
    scope: EnrollmentSeriesScope,
  ): Promise<EnrollmentPoint[]>;
  listCommunityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    scope: CommunityPeopleScope,
  ): Promise<Page<CommunityMemberListItem>>;
  listSpaceMembers(
    spaceId: string,
    query: SpaceMembersQuery,
    scope: CommunityPeopleScope,
  ): Promise<SpaceMembersPage>;
  getSpaceMember(
    spaceId: string,
    orgUserId: string,
    scope: CommunityPeopleScope,
  ): Promise<SpaceMemberDetail>;
  getEventAnalytics(eventId: string, scope: QueryScope): Promise<EventAnalytics>;
}

function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

const ITEM_PEOPLE_READERS: readonly [ContentType, Permission][] = [
  ['course', 'progress:read'],
  ['event', 'events:read'],
  ['community', 'communities:moderate'],
];

function enrollmentSeriesScope(actor: Actor, query: EnrollmentSeriesQuery): EnrollmentSeriesScope {
  if (query.contentId === undefined) {
    actor.permissions.require('analytics:read');
    return { ...scopeOf(actor), types: 'all' };
  }
  const contentId = query.contentId;
  const types = ITEM_PEOPLE_READERS.filter(([, permission]) =>
    actor.permissions.has(permission, contentId),
  ).map(([type]) => type);
  if (types.length === 0) {
    throw new ForbiddenError(
      'You need progress:read on this course, events:read on this event or communities:moderate on this community',
    );
  }
  return { ...scopeOf(actor), types };
}

function communityPeopleScope(actor: Actor): CommunityPeopleScope {
  return {
    ...scopeOf(actor),
    reads: actor.permissions.where('communities:read'),
    moderates: actor.permissions.where('communities:moderate'),
    people: actor.permissions.has('people:read'),
  };
}

export const entitlementsQueryAccess: QueryAccess<EntitlementsQueries> = {
  listGrants: (actor, query) => {
    const everyGrant = actor.permissions.has('access:read');
    const course =
      query.contentId !== undefined && actor.permissions.has('progress:read', query.contentId)
        ? query.contentId
        : null;
    if (!everyGrant && course === null) {
      throw new ForbiddenError(
        query.contentId === undefined
          ? 'You need access:read'
          : 'You need access:read, or progress:read on this course, to see who holds it',
      );
    }
    return {
      ...scopeOf(actor),
      everyGrant,
      people: actor.permissions.has('people:read'),
      course,
    };
  },
  getGrant: (actor) => ({
    ...scopeOf(actor),
    everyGrant: actor.permissions.has('access:read'),
    people: actor.permissions.has('people:read'),
    events: actor.permissions.where('events:write'),
    courses: actor.permissions.where('progress:read'),
  }),
  listEventAttendees: (actor, eventId) => {
    actor.permissions.require('events:read', eventId);
    return scopeOf(actor);
  },
  listCourseLearners: (actor, courseId) => {
    actor.permissions.require('progress:read', courseId);
    return scopeOf(actor);
  },
  listEnrollmentSeries: enrollmentSeriesScope,
  listCommunityMembers: communityPeopleScope,
  listSpaceMembers: communityPeopleScope,
  getSpaceMember: communityPeopleScope,
  getEventAnalytics: (actor, eventId) => {
    actor.permissions.require('events:read', eventId);
    return scopeOf(actor);
  },
};
