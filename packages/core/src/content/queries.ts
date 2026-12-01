import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import {
  communityScope,
  reachOf,
  scopeOf,
  type CommunityScope,
  type PermissionReach,
  type QueryAccess,
  type QueryScope,
} from '../shared/queries.js';
import type {
  ActivityDetail,
  ActivityListItem,
  BundleDetail,
  BundleListItem,
  CommunitiesQuery,
  CommunityDetail,
  CommunityListItem,
  ContentListItem,
  ContentType,
  CourseDetail,
  CourseListItem,
  DownloadDetail,
  DownloadListItem,
  EventCalendarEntry,
  EventDetail,
  EventListItem,
  EventsQuery,
  ListBundlesQuery,
  ListContentQuery,
  ListCoursesQuery,
  ListDownloadsQuery,
  ModuleListItem,
  NotificationCategoryListInUse,
  Page,
  Permission,
  SpaceDetail,
  SpaceListItem,
} from '../types/index.js';

export interface ReadScope extends QueryScope {
  reads: PermissionReach;
}

export interface ContentListScope extends CommunityScope {
  types: { type: ContentType; reads: PermissionReach }[];
}

export interface SpacesScope extends CommunityScope {
  linked: {
    course: PermissionReach;
    download: PermissionReach;
    community: PermissionReach;
    event: PermissionReach;
  };
}

export interface ContentQueries {
  listContent(query: ListContentQuery, scope: ContentListScope): Promise<Page<ContentListItem>>;
  listCourses(query: ListCoursesQuery, scope: ReadScope): Promise<Page<CourseListItem>>;
  getCourse(courseId: string, scope: ReadScope): Promise<CourseDetail>;
  listModules(courseId: string, scope: ReadScope): Promise<ModuleListItem[]>;
  listActivities(courseId: string, scope: ReadScope): Promise<ActivityListItem[]>;
  getActivity(activityId: string, scope: ReadScope): Promise<ActivityDetail>;
  listDownloads(query: ListDownloadsQuery, scope: ReadScope): Promise<Page<DownloadListItem>>;
  getDownload(downloadId: string, scope: ReadScope): Promise<DownloadDetail>;
  listBundles(query: ListBundlesQuery, scope: QueryScope): Promise<Page<BundleListItem>>;
  getBundle(bundleId: string, scope: QueryScope): Promise<BundleDetail>;
  listEvents(query: EventsQuery, scope: ReadScope): Promise<Page<EventListItem>>;
  getEvent(eventId: string, scope: ReadScope): Promise<EventDetail>;
  getEventCalendarEntry(eventId: string, scope: ReadScope): Promise<EventCalendarEntry>;
  listCommunities(
    query: CommunitiesQuery,
    scope: CommunityScope,
  ): Promise<Page<CommunityListItem>>;
  getCommunity(communityId: string, scope: CommunityScope): Promise<CommunityDetail>;
  listSpaces(communityId: string, scope: SpacesScope): Promise<SpaceListItem[]>;
  getSpace(spaceId: string, scope: SpacesScope): Promise<SpaceDetail>;
  getCommunityNotificationCategories(
    communityId: string,
    scope: QueryScope,
  ): Promise<NotificationCategoryListInUse>;
}

function readScope(actor: Actor, permission: Permission): ReadScope {
  return { ...scopeOf(actor), reads: reachOf(actor, permission) };
}

const CONTENT_READERS: Record<Exclude<ContentType, 'community'>, readonly Permission[]> = {
  course: ['courses:read'],
  download: ['downloads:read'],
  event: ['events:read'],
};

const CONTENT_TYPES: readonly ContentType[] = ['course', 'download', 'community', 'event'];

function contentListScope(actor: Actor, query: ListContentQuery): ContentListScope {
  const asked = query.type?.length ? [...new Set(query.type)] : undefined;
  const scope = communityScope(actor);
  const types: ContentListScope['types'] = [];
  for (const type of asked ?? CONTENT_TYPES) {
    if (type === 'community') {
      types.push({ type, reads: scope.communities.reads });
      continue;
    }
    const reads = reachOf(actor, ...CONTENT_READERS[type]);
    if (reads.org || reads.content.length > 0) {
      types.push({ type, reads });
    } else if (asked) {
      throw new ForbiddenError(`You cannot see ${type}s`);
    }
  }
  if (types.length === 0) {
    throw new ForbiddenError('You cannot see any content');
  }
  return { ...scope, types };
}

function spacesScope(actor: Actor): SpacesScope {
  const scope = communityScope(actor);
  return {
    ...scope,
    linked: {
      course: reachOf(actor, 'courses:read'),
      download: reachOf(actor, 'downloads:read'),
      community: scope.communities.reads,
      event: reachOf(actor, 'events:read'),
    },
  };
}

export const contentQueryAccess: QueryAccess<ContentQueries> = {
  listContent: (actor, query) => contentListScope(actor, query),
  listCourses: (actor) => readScope(actor, 'courses:read'),
  getCourse: (actor) => readScope(actor, 'courses:read'),
  listModules: (actor) => readScope(actor, 'courses:read'),
  listActivities: (actor) => readScope(actor, 'courses:read'),
  getActivity: (actor) => readScope(actor, 'courses:read'),
  listDownloads: (actor) => readScope(actor, 'downloads:read'),
  getDownload: (actor) => readScope(actor, 'downloads:read'),
  listBundles: (actor) => {
    actor.permissions.require('bundles:read');
    return scopeOf(actor);
  },
  getBundle: (actor) => {
    actor.permissions.require('bundles:read');
    return scopeOf(actor);
  },
  listEvents: (actor) => readScope(actor, 'events:read'),
  getEvent: (actor) => readScope(actor, 'events:read'),
  getEventCalendarEntry: (actor) => readScope(actor, 'events:read'),
  listCommunities: communityScope,
  getCommunity: communityScope,
  listSpaces: spacesScope,
  getSpace: spacesScope,
  getCommunityNotificationCategories: (actor, communityId) => {
    actor.permissions.require('communities:read', communityId);
    return scopeOf(actor);
  },
};
