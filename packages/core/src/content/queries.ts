import type { Actor, EffectivePermissions } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  CommunitiesQuery,
  CommunityDetail,
  CommunityListItem,
  EventCalendarEntry,
  EventDetail,
  EventListItem,
  EventsQuery,
  Page,
  SpaceListItem,
} from '../types/index.js';

export type PermissionReach = ReturnType<EffectivePermissions['where']>;

export interface EventsScope extends QueryScope {
  reads: PermissionReach;
}

export interface CommunitiesScope extends QueryScope {
  reads: PermissionReach;
  moderates: PermissionReach;
}

export interface SpacesScope extends CommunitiesScope {
  linked: {
    course: PermissionReach;
    download: PermissionReach;
    community: PermissionReach;
    event: PermissionReach;
  };
}

export interface ContentQueries {
  listEvents(query: EventsQuery, scope: EventsScope): Promise<Page<EventListItem>>;
  getEvent(eventId: string, scope: EventsScope): Promise<EventDetail>;
  getEventCalendarEntry(eventId: string, scope: EventsScope): Promise<EventCalendarEntry>;
  listCommunities(
    query: CommunitiesQuery,
    scope: CommunitiesScope,
  ): Promise<Page<CommunityListItem>>;
  getCommunity(communityId: string, scope: CommunitiesScope): Promise<CommunityDetail>;
  listSpaces(communityId: string, scope: SpacesScope): Promise<SpaceListItem[]>;
  getSpace(communityId: string, spaceId: string, scope: SpacesScope): Promise<SpaceListItem>;
}

function eventsScope(actor: Actor): EventsScope {
  return {
    orgId: actor.orgId,
    viewerId: actor.id,
    reads: actor.permissions.where('events:read'),
  };
}

function communitiesScope(actor: Actor): CommunitiesScope {
  return {
    orgId: actor.orgId,
    viewerId: actor.id,
    reads: actor.permissions.where('communities:read'),
    moderates: actor.permissions.where('communities:moderate'),
  };
}

function spacesScope(actor: Actor): SpacesScope {
  const reads = actor.permissions.where('communities:read');
  return {
    ...communitiesScope(actor),
    linked: {
      course: actor.permissions.where('courses:read'),
      download: actor.permissions.where('downloads:read'),
      community: reads,
      event: actor.permissions.where('events:read'),
    },
  };
}

export const contentQueryAccess: QueryAccess<ContentQueries> = {
  listEvents: eventsScope,
  getEvent: eventsScope,
  getEventCalendarEntry: eventsScope,
  listCommunities: communitiesScope,
  getCommunity: communitiesScope,
  listSpaces: spacesScope,
  getSpace: spacesScope,
};
