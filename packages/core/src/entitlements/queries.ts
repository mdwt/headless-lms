import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import type { PermissionReach, QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  CommunityMemberListItem,
  ContentType,
  CommunityMembersQuery,
  CourseLearnersPage,
  CourseLearnersQuery,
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

export interface ItemPeople {
  id: string;
  types: ContentType[];
}

export interface GrantsScope extends QueryScope {
  item: ItemPeople | null;
}

export interface ItemPeopleReach {
  course: PermissionReach;
  event: PermissionReach;
  community: PermissionReach;
}

export interface GrantScope extends QueryScope {
  everyGrant: boolean;
  items: ItemPeopleReach;
}

export interface EnrollmentSeriesScope extends QueryScope {
  item: ItemPeople | null;
}

export interface CommunityPeopleScope extends QueryScope {
  reads: PermissionReach;
  moderates: PermissionReach;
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

function communityPeopleScope(actor: Actor): CommunityPeopleScope {
  return {
    ...scopeOf(actor),
    reads: actor.permissions.where('communities:read'),
    moderates: actor.permissions.where('communities:moderate'),
  };
}

const ITEM_PEOPLE: Record<keyof ItemPeopleReach, Permission> = {
  course: 'progress:read',
  event: 'events:read',
  community: 'communities:moderate',
};

const ITEM_TYPES = Object.keys(ITEM_PEOPLE) as (keyof ItemPeopleReach)[];

function itemPeople(actor: Actor, contentId: string): ItemPeople {
  return {
    id: contentId,
    types: ITEM_TYPES.filter((type) => actor.permissions.has(ITEM_PEOPLE[type], contentId)),
  };
}

function seesEveryGrant(actor: Actor): boolean {
  return actor.permissions.has('access:read') && actor.permissions.has('people:read');
}

export const entitlementsQueryAccess: QueryAccess<EntitlementsQueries> = {
  listGrants: (actor, query) => {
    if (seesEveryGrant(actor)) {
      return { ...scopeOf(actor), item: null };
    }
    const item = query.contentId === undefined ? null : itemPeople(actor, query.contentId);
    if (!item || item.types.length === 0) {
      throw new ForbiddenError(
        query.contentId === undefined
          ? 'You need access:read and people:read'
          : "You need access:read and people:read, or the item's people permission: progress:read on a course, events:read on an event, communities:moderate on a community",
      );
    }
    return { ...scopeOf(actor), item };
  },
  getGrant: (actor) => ({
    ...scopeOf(actor),
    everyGrant: seesEveryGrant(actor),
    items: {
      course: actor.permissions.where(ITEM_PEOPLE.course),
      event: actor.permissions.where(ITEM_PEOPLE.event),
      community: actor.permissions.where(ITEM_PEOPLE.community),
    },
  }),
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
      return { ...scopeOf(actor), item: null };
    }
    const item = itemPeople(actor, query.contentId);
    if (item.types.length === 0) {
      throw new ForbiddenError(
        "You need the item's people permission: progress:read on a course, events:read on an event, communities:moderate on a community",
      );
    }
    return { ...scopeOf(actor), item };
  },
  listCommunityMembers: communityPeopleScope,
  listSpaceMembers: communityPeopleScope,
  getSpaceMember: communityPeopleScope,
  getEventAnalytics: (actor, eventId) => {
    actor.permissions.require('events:read', eventId);
    return scopeOf(actor);
  },
};
