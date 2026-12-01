import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  CommunityMemberListItem,
  CommunityMembersQuery,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EnrollmentSeriesQuery,
  EntitlementListItem,
  EntitlementsQuery,
  EventAttendee,
  EventAttendeesQuery,
  Page,
  SpaceMemberDetail,
  SpaceMembersPage,
  SpaceMembersQuery,
} from '../types/index.js';

export interface GrantsScope extends QueryScope {
  everyGrant: boolean;
  people: boolean;
  course: string | null;
}

export interface CommunityPeopleScope extends QueryScope {
  reads: boolean;
  moderates: boolean;
  people: boolean;
}

export interface EntitlementsQueries {
  listGrants(query: EntitlementsQuery, scope: GrantsScope): Promise<Page<EntitlementListItem>>;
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
  listEnrollmentSeries(query: EnrollmentSeriesQuery, scope: QueryScope): Promise<EnrollmentPoint[]>;
  listCommunityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    scope: CommunityPeopleScope,
  ): Promise<Page<CommunityMemberListItem>>;
  listSpaceMembers(
    communityId: string,
    spaceId: string,
    query: SpaceMembersQuery,
    scope: CommunityPeopleScope,
  ): Promise<SpaceMembersPage>;
  getSpaceMember(
    communityId: string,
    spaceId: string,
    orgUserId: string,
    scope: CommunityPeopleScope,
  ): Promise<SpaceMemberDetail>;
}

function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

function communityPeopleScope(actor: Actor, communityId: string): CommunityPeopleScope {
  return {
    ...scopeOf(actor),
    reads: actor.permissions.has('communities:read', communityId),
    moderates: actor.permissions.has('communities:moderate', communityId),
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
  listEventAttendees: (actor, eventId) => {
    actor.permissions.require('events:read', eventId);
    return scopeOf(actor);
  },
  listCourseLearners: (actor, courseId) => {
    actor.permissions.require('progress:read', courseId);
    return scopeOf(actor);
  },
  listEnrollmentSeries: (actor, query) => {
    if (query.contentId === undefined) {
      actor.permissions.require('analytics:read');
    } else {
      actor.permissions.require('progress:read', query.contentId);
    }
    return scopeOf(actor);
  },
  listCommunityMembers: communityPeopleScope,
  listSpaceMembers: communityPeopleScope,
  getSpaceMember: communityPeopleScope,
};
