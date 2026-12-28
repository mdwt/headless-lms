import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import {
  communityScope,
  scopeOf,
  type CommunityScope,
  type PermissionReach,
  type QueryAccess,
  type QueryScope,
} from '../shared/queries.js';
import type {
  CommunityMemberContact,
  CommunityMemberDetail,
  CommunityMemberListItem,
  ContentType,
  CommunityMembersQuery,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EnrollmentSeriesQuery,
  EntitlementDetail,
  EntitlementListItem,
  EntitlementsQuery,
  EventAnalytics,
  EventAttendee,
  EventAttendeesQuery,
  Page,
  Permission,
  SpaceMemberContactsPage,
  SpaceMemberDetail,
  SpaceMembersPage,
  SpaceMembersQuery,
} from '../types/index.js';

export interface ItemPeople {
  id: string;
  types: ContentType[];
}

export interface EntitlementsScope extends CommunityScope {
  item: ItemPeople | null;
}

export interface ItemPeopleReach {
  course: PermissionReach;
  event: PermissionReach;
}

export interface EntitlementScope extends CommunityScope {
  everyGrant: boolean;
  items: ItemPeopleReach;
}

export interface EnrollmentSeriesScope extends CommunityScope {
  item: ItemPeople | null;
}

export interface EntitlementsQueries {
  listEntitlements(query: EntitlementsQuery, scope: EntitlementsScope): Promise<Page<EntitlementListItem>>;
  getEntitlement(grantId: string, scope: EntitlementScope): Promise<EntitlementDetail>;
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
    scope: CommunityScope,
  ): Promise<Page<CommunityMemberListItem>>;
  listCommunityMemberContacts(
    communityId: string,
    query: CommunityMembersQuery,
    scope: CommunityScope,
  ): Promise<Page<CommunityMemberContact>>;
  getCommunityMember(
    communityId: string,
    orgUserId: string,
    scope: CommunityScope,
  ): Promise<CommunityMemberDetail>;
  listSpaceMembers(
    spaceId: string,
    query: SpaceMembersQuery,
    scope: CommunityScope,
  ): Promise<SpaceMembersPage>;
  listSpaceMemberContacts(
    spaceId: string,
    query: SpaceMembersQuery,
    scope: CommunityScope,
  ): Promise<SpaceMemberContactsPage>;
  getSpaceMember(
    spaceId: string,
    orgUserId: string,
    scope: CommunityScope,
  ): Promise<SpaceMemberDetail>;
  getEventAnalytics(eventId: string, scope: QueryScope): Promise<EventAnalytics>;
}

const ITEM_PEOPLE = {
  course: 'progress:read',
  event: 'events:read',
  community: 'communities:moderate',
} as const satisfies Record<string, Permission>;

const ITEM_TYPES = Object.keys(ITEM_PEOPLE) as (keyof typeof ITEM_PEOPLE)[];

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
  listEntitlements: (actor, query) => {
    if (seesEveryGrant(actor)) {
      return { ...communityScope(actor), item: null };
    }
    const item = query.contentId === undefined ? null : itemPeople(actor, query.contentId);
    if (!item || item.types.length === 0) {
      throw new ForbiddenError(
        query.contentId === undefined
          ? 'You need access:read and people:read'
          : "You need access:read and people:read, or the item's people permission: progress:read on a course, events:read on an event, communities:moderate on a community",
      );
    }
    return { ...communityScope(actor), item };
  },
  getEntitlement: (actor) => ({
    ...communityScope(actor),
    everyGrant: seesEveryGrant(actor),
    items: {
      course: actor.permissions.where(ITEM_PEOPLE.course),
      event: actor.permissions.where(ITEM_PEOPLE.event),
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
      return { ...communityScope(actor), item: null };
    }
    const item = itemPeople(actor, query.contentId);
    if (item.types.length === 0) {
      throw new ForbiddenError(
        "You need the item's people permission: progress:read on a course, events:read on an event, communities:moderate on a community",
      );
    }
    return { ...communityScope(actor), item };
  },
  listCommunityMembers: communityScope,
  getCommunityMember: communityScope,
  listCommunityMemberContacts: (actor, communityId) => {
    actor.permissions.require('communities:moderate', communityId);
    return communityScope(actor);
  },
  listSpaceMembers: communityScope,
  listSpaceMemberContacts: (actor) => {
    if (!actor.permissions.anywhere('communities:moderate')) {
      throw new ForbiddenError('You need communities:moderate');
    }
    return communityScope(actor);
  },
  getSpaceMember: communityScope,
  getEventAnalytics: (actor, eventId) => {
    actor.permissions.require('events:read', eventId);
    return scopeOf(actor);
  },
};
