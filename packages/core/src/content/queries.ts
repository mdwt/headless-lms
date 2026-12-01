import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import type { PermissionReach, QueryAccess, QueryScope } from '../shared/queries.js';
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
  SpaceListItem,
} from '../types/index.js';

export type { PermissionReach };

export interface ReadScope extends QueryScope {
  reads: PermissionReach;
}

export interface DownloadDetailScope extends ReadScope {
  countsAccess: boolean;
}

export interface ContentListScope extends QueryScope {
  types: { type: ContentType; reads: PermissionReach }[];
}

export interface CommunitiesScope extends ReadScope {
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
  listContent(query: ListContentQuery, scope: ContentListScope): Promise<Page<ContentListItem>>;
  listCourses(query: ListCoursesQuery, scope: ReadScope): Promise<Page<CourseListItem>>;
  getCourse(courseId: string, scope: ReadScope): Promise<CourseDetail>;
  listModules(courseId: string, scope: ReadScope): Promise<ModuleListItem[]>;
  listActivities(courseId: string, scope: ReadScope): Promise<ActivityListItem[]>;
  getActivity(courseId: string, activityId: string, scope: ReadScope): Promise<ActivityDetail>;
  listDownloads(query: ListDownloadsQuery, scope: ReadScope): Promise<Page<DownloadListItem>>;
  getDownload(downloadId: string, scope: DownloadDetailScope): Promise<DownloadDetail>;
  listBundles(query: ListBundlesQuery, scope: QueryScope): Promise<Page<BundleListItem>>;
  getBundle(bundleId: string, scope: QueryScope): Promise<BundleDetail>;
  listEvents(query: EventsQuery, scope: ReadScope): Promise<Page<EventListItem>>;
  getEvent(eventId: string, scope: ReadScope): Promise<EventDetail>;
  getEventCalendarEntry(eventId: string, scope: ReadScope): Promise<EventCalendarEntry>;
  listCommunities(
    query: CommunitiesQuery,
    scope: CommunitiesScope,
  ): Promise<Page<CommunityListItem>>;
  getCommunity(communityId: string, scope: CommunitiesScope): Promise<CommunityDetail>;
  listSpaces(communityId: string, scope: SpacesScope): Promise<SpaceListItem[]>;
  getSpace(communityId: string, spaceId: string, scope: SpacesScope): Promise<SpaceListItem>;
  getCommunityNotificationCategories(
    communityId: string,
    scope: QueryScope,
  ): Promise<NotificationCategoryListInUse>;
}

function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

function reachOf(actor: Actor, permissions: readonly Permission[]): PermissionReach {
  const wheres = permissions.map((permission) => actor.permissions.where(permission));
  return {
    org: wheres.some((where) => where.org),
    content: [...new Set(wheres.flatMap((where) => where.content))],
  };
}

function readScope(actor: Actor, permission: Permission): ReadScope {
  return { ...scopeOf(actor), reads: reachOf(actor, [permission]) };
}

const CONTENT_READERS: Record<ContentType, readonly Permission[]> = {
  course: ['courses:read'],
  download: ['downloads:read'],
  community: ['communities:read', 'communities:moderate'],
  event: ['events:read'],
};

const CONTENT_TYPES: readonly ContentType[] = ['course', 'download', 'community', 'event'];

function contentListScope(actor: Actor, query: ListContentQuery): ContentListScope {
  const asked = query.type?.length ? [...new Set(query.type)] : undefined;
  const types: ContentListScope['types'] = [];
  for (const type of asked ?? CONTENT_TYPES) {
    const reads = reachOf(actor, CONTENT_READERS[type]);
    if (reads.org || reads.content.length > 0) {
      types.push({ type, reads });
    } else if (asked) {
      throw new ForbiddenError(`You cannot see ${type}s`);
    }
  }
  if (types.length === 0) {
    throw new ForbiddenError('You cannot see any content');
  }
  return { ...scopeOf(actor), types };
}

function communitiesScope(actor: Actor): CommunitiesScope {
  return {
    ...readScope(actor, 'communities:read'),
    moderates: reachOf(actor, ['communities:moderate']),
  };
}

function spacesScope(actor: Actor): SpacesScope {
  const scope = communitiesScope(actor);
  return {
    ...scope,
    linked: {
      course: reachOf(actor, ['courses:read']),
      download: reachOf(actor, ['downloads:read']),
      community: scope.reads,
      event: reachOf(actor, ['events:read']),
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
  getDownload: (actor) => ({
    ...readScope(actor, 'downloads:read'),
    countsAccess: actor.permissions.has('access:read'),
  }),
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
  listCommunities: communitiesScope,
  getCommunity: communitiesScope,
  listSpaces: spacesScope,
  getSpace: spacesScope,
  getCommunityNotificationCategories: (actor, communityId) => {
    actor.permissions.require('communities:read', communityId);
    return scopeOf(actor);
  },
};
