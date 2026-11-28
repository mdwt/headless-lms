import type { Actor } from '../../shared/actor.js';
import type { EventAsset, EventFile, LinkedFilesQuery, Page } from '../../types/index.js';
import type { ReadyFile } from '../../assets/index.js';
import type {
  ActivityView,
  CommunityHome,
  CommunityHomeSpace,
  CourseProgressView,
  CourseView,
  DirectoryEntry,
  DirectoryQuery,
  DownloadFile,
  DownloadView,
  EventAttendee,
  EventAttendeeRow,
  MemberEventAttendeesQuery,
  EventReader,
  MemberEvent,
  MemberEventSummary,
  MemberEventsQuery,
  MemberCourseCounts,
  MemberCourseRow,
  MemberCoursesQuery,
  MemberSummary,
  MemberCourseView,
  MemberDownloadRow,
  MemberDownloadsQuery,
  MemberDownloadView,
  MemberViewer,
  OutlineModule,
  NotificationView,
  NotificationsView,
  NotificationUnreadCounts,
  CommunityNotificationSettingsView,
  OrgNotificationSettingsView,
} from './model.js';
import type { NotificationFilter, NotificationListPage } from '../../types/index.js';
import type { MemberActor } from '../../identity/index.js';
import type { EventFaces } from '../events/index.js';

export interface MemberReportService {
  /** Who the caller is in the org, and the permissions they hold. */
  viewer(actor: Actor): MemberViewer;
  listCourses(query: MemberCoursesQuery, actor: Actor): Promise<Page<MemberCourseView>>;
  summary(actor: Actor): Promise<MemberSummary>;
  getCourse(courseId: string, actor: Actor): Promise<CourseView>;
  getCourseOutline(
    courseId: string,
    settingsKeys: string[],
    actor: Actor,
  ): Promise<OutlineModule[]>;
  getCourseActivity(courseId: string, activityId: string, actor: Actor): Promise<ActivityView>;
  courseProgress(courseId: string, actor: Actor): Promise<CourseProgressView>;
  listDownloads(query: MemberDownloadsQuery, actor: Actor): Promise<Page<MemberDownloadView>>;
  getDownload(
    downloadId: string,
    actor: Actor,
  ): Promise<{ download: DownloadView; assets: DownloadFile[] }>;
  getEvent(eventId: string, actor: Actor): Promise<MemberEvent>;
  listEvents(query: MemberEventsQuery, actor: Actor): Promise<Page<MemberEventSummary>>;
  eventCalendar(eventId: string, actor: Actor): Promise<string>;
  eventAttendees(
    eventId: string,
    query: MemberEventAttendeesQuery,
    actor: Actor,
  ): Promise<Page<EventAttendee>>;
  eventFiles(eventId: string, query: LinkedFilesQuery, actor: Actor): Promise<Page<EventFile>>;
  directory(
    communityId: string,
    query: DirectoryQuery,
    actor: Actor,
  ): Promise<Page<DirectoryEntry>>;
  communityHome(communityId: string, actor: Actor): Promise<CommunityHome>;
  communitySpace(communityId: string, spaceId: string, actor: Actor): Promise<CommunityHomeSpace>;
  notifications(
    filter: NotificationFilter,
    page: NotificationListPage,
    actor: MemberActor,
  ): Promise<NotificationsView>;
  notification(notificationId: string, actor: MemberActor): Promise<NotificationView>;
  notificationUnreadCounts(
    filter: Omit<NotificationFilter, 'unread'>,
    actor: MemberActor,
  ): Promise<NotificationUnreadCounts>;
  /** The person's notification settings in a community they can open, resolved per channel. */
  communityNotificationSettings(
    communityId: string,
    actor: MemberActor,
  ): Promise<CommunityNotificationSettingsView>;
  /** The person's notification settings for the org's categories. */
  orgNotificationSettings(actor: MemberActor): Promise<OrgNotificationSettingsView>;
}

export interface MemberReportRepository {
  courses(
    orgId: string,
    orgUserId: string,
    query: MemberCoursesQuery,
  ): Promise<Page<MemberCourseRow>>;
  courseCounts(orgId: string, orgUserId: string): Promise<MemberCourseCounts>;
  downloads(
    orgId: string,
    orgUserId: string,
    query: MemberDownloadsQuery,
  ): Promise<Page<MemberDownloadRow>>;
  directory(
    orgId: string,
    communityId: string,
    query: DirectoryQuery & { people: string[] },
    readerIds: string[],
  ): Promise<Page<string>>;
  spaceMemberCounts(
    orgId: string,
    communityId: string,
    excluding: string[],
  ): Promise<Record<string, number>>;
  eventAttendees(
    orgId: string,
    eventId: string,
    query: MemberEventAttendeesQuery & { people?: string[] },
  ): Promise<Page<EventAttendeeRow>>;
  eventFiles(
    orgId: string,
    eventId: string,
    query: LinkedFilesQuery,
  ): Promise<Page<EventAsset & ReadyFile>>;
  eventFaces(orgId: string, eventIds: string[], limit: number): Promise<Record<string, EventFaces>>;
  directEventGrants(orgId: string, orgUserId: string, eventIds: string[]): Promise<string[]>;
  events(
    orgId: string,
    query: MemberEventsQuery,
    reader: EventReader,
    now: Date,
  ): Promise<Page<string>>;
}
