import type { Actor } from '../shared/actor.js';
import { ForbiddenError } from '../shared/errors.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  ActivityDetail,
  ActivityListItem,
  BundleDetail,
  BundleListItem,
  ContentListItem,
  ContentType,
  CourseDetail,
  CourseListItem,
  DownloadDetail,
  DownloadListItem,
  ListBundlesQuery,
  ListContentQuery,
  ListCoursesQuery,
  ListDownloadsQuery,
  ModuleListItem,
  Page,
  Permission,
} from '../types/index.js';

export type ReadCover = 'all' | string[];

export interface ItemReadScope extends QueryScope {
  reads: ReadCover;
}

export interface DownloadDetailScope extends ItemReadScope {
  countsAccess: boolean;
}

export interface ContentListScope extends QueryScope {
  types: { type: ContentType; reads: ReadCover }[];
}

export interface ContentQueries {
  listContent(query: ListContentQuery, scope: ContentListScope): Promise<Page<ContentListItem>>;
  listCourses(query: ListCoursesQuery, scope: ItemReadScope): Promise<Page<CourseListItem>>;
  getCourse(courseId: string, scope: ItemReadScope): Promise<CourseDetail>;
  listModules(courseId: string, scope: ItemReadScope): Promise<ModuleListItem[]>;
  listActivities(courseId: string, scope: ItemReadScope): Promise<ActivityListItem[]>;
  getActivity(courseId: string, activityId: string, scope: ItemReadScope): Promise<ActivityDetail>;
  listDownloads(query: ListDownloadsQuery, scope: ItemReadScope): Promise<Page<DownloadListItem>>;
  getDownload(downloadId: string, scope: DownloadDetailScope): Promise<DownloadDetail>;
  listBundles(query: ListBundlesQuery, scope: QueryScope): Promise<Page<BundleListItem>>;
  getBundle(bundleId: string, scope: QueryScope): Promise<BundleDetail>;
}

function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

function coverOf(actor: Actor, permissions: readonly Permission[]): ReadCover {
  const wheres = permissions.map((permission) => actor.permissions.where(permission));
  return wheres.some((where) => where.org)
    ? 'all'
    : [...new Set(wheres.flatMap((where) => where.content))];
}

function readScope(actor: Actor, permission: Permission): ItemReadScope {
  return { ...scopeOf(actor), reads: coverOf(actor, [permission]) };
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
    const reads = coverOf(actor, CONTENT_READERS[type]);
    if (reads === 'all' || reads.length > 0) {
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
};
