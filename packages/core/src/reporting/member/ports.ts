import type { Actor } from '../../shared/actor.js';
import type { Page } from '../../types/index.js';
import type {
  ActivityView,
  CourseProgressView,
  CourseView,
  DirectoryEntry,
  DirectoryQuery,
  DownloadFile,
  DownloadView,
  MemberViewer,
  Module,
} from './model.js';

export interface MemberReportService {
  /** Who the caller is in the org, and the permissions they hold. */
  viewer(actor: Actor): MemberViewer;
  listCourses(actor: Actor): Promise<CourseView[]>;
  getCourse(courseId: string, actor: Actor): Promise<CourseView>;
  listModules(courseId: string, actor: Actor): Promise<Module[]>;
  listActivities(courseId: string, actor: Actor): Promise<ActivityView[]>;
  courseProgress(courseId: string, actor: Actor): Promise<CourseProgressView>;
  listDownloads(actor: Actor): Promise<DownloadView[]>;
  getDownload(
    downloadId: string,
    actor: Actor,
  ): Promise<{ download: DownloadView; assets: DownloadFile[] }>;
  directory(
    communityId: string,
    query: DirectoryQuery,
    actor: Actor,
  ): Promise<Page<DirectoryEntry>>;
}

export interface MemberReportRepository {
  directory(
    orgId: string,
    communityId: string,
    query: DirectoryQuery & { people: string[] },
    readerIds: string[],
  ): Promise<Page<string>>;
}
