import type {
  ContentListScope,
  ContentQueries,
  DownloadDetailScope,
  ItemReadScope,
} from "@headless-lms/core/content";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  ActivityDetail,
  ActivityListItem,
  BundleDetail,
  BundleListItem,
  ContentListItem,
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
} from "@headless-lms/core/types";
import { getBundle, listBundles } from "./content/bundles.js";
import { listContent, type ContentQueryPorts } from "./content/catalog.js";
import { getCourse, listCourses } from "./content/courses.js";
import { getDownload, listDownloads } from "./content/downloads.js";
import { getActivity, listActivities, listModules } from "./content/modules.js";
import type { QueryDb } from "./db.js";

export type { ContentQueryPorts } from "./content/catalog.js";

export class DrizzleContentQueries implements ContentQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: ContentQueryPorts,
  ) {}

  listContent(query: ListContentQuery, scope: ContentListScope): Promise<Page<ContentListItem>> {
    return listContent(this.db, query, scope);
  }

  listCourses(query: ListCoursesQuery, scope: ItemReadScope): Promise<Page<CourseListItem>> {
    return listCourses(this.db, this.ports, query, scope);
  }

  getCourse(courseId: string, scope: ItemReadScope): Promise<CourseDetail> {
    return getCourse(this.db, this.ports, courseId, scope);
  }

  listModules(courseId: string, scope: ItemReadScope): Promise<ModuleListItem[]> {
    return listModules(this.db, courseId, scope);
  }

  listActivities(courseId: string, scope: ItemReadScope): Promise<ActivityListItem[]> {
    return listActivities(this.db, this.ports, courseId, scope);
  }

  getActivity(courseId: string, activityId: string, scope: ItemReadScope): Promise<ActivityDetail> {
    return getActivity(this.db, this.ports, courseId, activityId, scope);
  }

  listDownloads(query: ListDownloadsQuery, scope: ItemReadScope): Promise<Page<DownloadListItem>> {
    return listDownloads(this.db, this.ports, query, scope);
  }

  getDownload(downloadId: string, scope: DownloadDetailScope): Promise<DownloadDetail> {
    return getDownload(this.db, this.ports, downloadId, scope);
  }

  listBundles(query: ListBundlesQuery, scope: QueryScope): Promise<Page<BundleListItem>> {
    return listBundles(this.db, query, scope);
  }

  getBundle(bundleId: string, scope: QueryScope): Promise<BundleDetail> {
    return getBundle(this.db, bundleId, scope);
  }
}
