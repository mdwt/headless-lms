import type { AssetLinks, FileUrls } from "@headless-lms/core/assets";
import type {
  ContentListScope,
  ContentQueries,
  ReadScope,
  SpacesScope,
} from "@headless-lms/core/content";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import type { NotificationCategoryLists } from "@headless-lms/core/shared/notification-categories";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  ActivityDetail,
  ActivityListItem,
  BundleDetail,
  BundleListItem,
  CommunitiesQuery,
  CommunityDetail,
  CommunityListItem,
  ContentListItem,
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
  Logger,
  ModuleListItem,
  NotificationCategoryListInUse,
  Page,
  SpaceDetail,
  SpaceListItem,
} from "@headless-lms/core/types";
import { getBundle, listBundles } from "./content/bundles.js";
import { listContent } from "./content/catalog.js";
import { getCommunity, listCommunities } from "./content/communities.js";
import { getCourse, listCourses } from "./content/courses.js";
import { getDownload, listDownloads } from "./content/downloads.js";
import { getEvent, getEventCalendarEntry, listEvents } from "./content/events.js";
import { getActivity, listActivities, listModules } from "./content/modules.js";
import { getCommunityNotificationCategories } from "./content/notification-categories.js";
import { getSpace, listSpaces } from "./content/spaces.js";
import type { CommunityScope } from "@headless-lms/core/shared/queries";
import type { QueryDb } from "./db.js";
import { translateDbErrors } from "../sql/pg-errors.js";

export interface ContentQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  links: AssetLinks;
  categoryLists: NotificationCategoryLists;
  logger: Logger;
}

export class DrizzleContentQueries implements ContentQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: ContentQueryPorts,
  ) {}

  listContent(query: ListContentQuery, scope: ContentListScope): Promise<Page<ContentListItem>> {
    return listContent(this.db, query, scope);
  }

  listCourses(query: ListCoursesQuery, scope: ReadScope): Promise<Page<CourseListItem>> {
    return listCourses(this.db, this.ports, query, scope);
  }

  getCourse(courseId: string, scope: ReadScope): Promise<CourseDetail> {
    return getCourse(this.db, this.ports, courseId, scope);
  }

  listModules(courseId: string, scope: ReadScope): Promise<ModuleListItem[]> {
    return listModules(this.db, courseId, scope);
  }

  listActivities(courseId: string, scope: ReadScope): Promise<ActivityListItem[]> {
    return listActivities(this.db, this.ports, courseId, scope);
  }

  getActivity(activityId: string, scope: ReadScope): Promise<ActivityDetail> {
    return getActivity(this.db, this.ports, activityId, scope);
  }

  listDownloads(query: ListDownloadsQuery, scope: ReadScope): Promise<Page<DownloadListItem>> {
    return listDownloads(this.db, this.ports, query, scope);
  }

  getDownload(downloadId: string, scope: ReadScope): Promise<DownloadDetail> {
    return getDownload(this.db, this.ports, downloadId, scope);
  }

  listBundles(query: ListBundlesQuery, scope: QueryScope): Promise<Page<BundleListItem>> {
    return listBundles(this.db, query, scope);
  }

  getBundle(bundleId: string, scope: QueryScope): Promise<BundleDetail> {
    return getBundle(this.db, bundleId, scope);
  }

  listEvents(query: EventsQuery, scope: ReadScope): Promise<Page<EventListItem>> {
    return listEvents(this.db, this.ports, query, scope);
  }

  getEvent(eventId: string, scope: ReadScope): Promise<EventDetail> {
    return getEvent(this.db, this.ports, eventId, scope);
  }

  getEventCalendarEntry(eventId: string, scope: ReadScope): Promise<EventCalendarEntry> {
    return getEventCalendarEntry(this.db, this.ports, eventId, scope);
  }

  listCommunities(
    query: CommunitiesQuery,
    scope: CommunityScope,
  ): Promise<Page<CommunityListItem>> {
    return listCommunities(this.db, this.ports, query, scope);
  }

  getCommunity(communityId: string, scope: CommunityScope): Promise<CommunityDetail> {
    return getCommunity(this.db, this.ports, communityId, scope);
  }

  listSpaces(communityId: string, scope: SpacesScope): Promise<SpaceListItem[]> {
    return listSpaces(this.db, this.ports, communityId, scope);
  }

  getSpace(spaceId: string, scope: SpacesScope): Promise<SpaceDetail> {
    return getSpace(this.db, this.ports, spaceId, scope);
  }

  getCommunityNotificationCategories(
    communityId: string,
    scope: QueryScope,
  ): Promise<NotificationCategoryListInUse> {
    return getCommunityNotificationCategories(this.db, this.ports, communityId, scope);
  }
}

translateDbErrors(DrizzleContentQueries);
