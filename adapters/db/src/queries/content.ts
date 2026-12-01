import type {
  CommunitiesScope,
  ContentQueries,
  EventsScope,
  SpacesScope,
} from "@headless-lms/core/content";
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
} from "@headless-lms/core/types";
import { getCommunity, listCommunities } from "./content/communities.js";
import { getEvent, getEventCalendarEntry, listEvents } from "./content/events.js";
import type { ContentQueryPorts } from "./content/reach.js";
import { getSpace, listSpaces } from "./content/spaces.js";
import type { QueryDb } from "./db.js";

export type { ContentQueryPorts } from "./content/reach.js";

export class DrizzleContentQueries implements ContentQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: ContentQueryPorts,
  ) {}

  listEvents(query: EventsQuery, scope: EventsScope): Promise<Page<EventListItem>> {
    return listEvents(this.db, this.ports, query, scope);
  }

  getEvent(eventId: string, scope: EventsScope): Promise<EventDetail> {
    return getEvent(this.db, this.ports, eventId, scope);
  }

  getEventCalendarEntry(eventId: string, scope: EventsScope): Promise<EventCalendarEntry> {
    return getEventCalendarEntry(this.db, this.ports, eventId, scope);
  }

  listCommunities(
    query: CommunitiesQuery,
    scope: CommunitiesScope,
  ): Promise<Page<CommunityListItem>> {
    return listCommunities(this.db, this.ports, query, scope);
  }

  getCommunity(communityId: string, scope: CommunitiesScope): Promise<CommunityDetail> {
    return getCommunity(this.db, this.ports, communityId, scope);
  }

  listSpaces(communityId: string, scope: SpacesScope): Promise<SpaceListItem[]> {
    return listSpaces(this.db, this.ports, communityId, scope);
  }

  getSpace(communityId: string, spaceId: string, scope: SpacesScope): Promise<SpaceListItem> {
    return getSpace(this.db, this.ports, communityId, spaceId, scope);
  }
}
