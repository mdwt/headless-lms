// reporting/admin — ports.
import type { Actor } from '../../shared/actor.js';
import type { ReadyFile } from '../../assets/index.js';
import type { ReadScope } from '../../organizations/index.js';
import type {
  DownloadAsset,
  DownloadFile,
  Entitlement,
  EventAsset,
  EventFile,
  LinkedFilesQuery,
  OrgUserProfile,
} from '../../types/index.js';
import type {
  EntitlementOverviewQuery,
  EntitlementOverviewRow,
  EntitlementTarget,
  CommunityAnalytics,
  CommunityModerationCounts,
  CommunitySummary,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearner,
  CourseLearnersQuery,
  CommentCounts,
  CourseSummary,
  DownloadFileTotals,
  DownloadSummary,
  LearnerGrantStatus,
  EnrollmentPoint,
  EventAnalytics,
  OverviewStats,
  Page,
  StudentAnalytics,
} from './model.js';

export interface AdminReportService {
  overview(actor: Actor): Promise<OverviewStats>;
  enrollments(days: number, actor: Actor): Promise<EnrollmentPoint[]>;
  courseAnalytics(courseId: string, actor: Actor): Promise<CourseAnalytics>;
  courseEnrollments(courseId: string, days: number, actor: Actor): Promise<CourseEnrollmentPoint[]>;
  courseSummary(courseId: string, actor: Actor): Promise<CourseSummary>;
  courseLearners(
    courseId: string,
    query: CourseLearnersQuery,
    actor: Actor,
  ): Promise<Page<CourseLearner>>;
  entitlements(
    query: EntitlementOverviewQuery,
    actor: Actor,
  ): Promise<Page<EntitlementOverviewRow>>;
  downloadSummary(downloadId: string, actor: Actor): Promise<DownloadSummary>;
  downloadFiles(
    downloadId: string,
    query: LinkedFilesQuery,
    actor: Actor,
  ): Promise<Page<DownloadFile>>;
  eventFiles(eventId: string, query: LinkedFilesQuery, actor: Actor): Promise<Page<EventFile>>;
  communitySummary(communityId: string, actor: Actor): Promise<CommunitySummary>;
  studentAnalytics(id: string, actor: Actor): Promise<StudentAnalytics>;
  communityAnalytics(communityId: string, actor: Actor): Promise<CommunityAnalytics>;
  eventAnalytics(eventId: string, actor: Actor): Promise<EventAnalytics>;
}

export interface CommentCountsReader {
  commentCounts(courseId: string, actor: Actor): Promise<CommentCounts>;
}

export interface ModerationCountsReader {
  moderationCounts(communityId: string, actor: Actor): Promise<CommunityModerationCounts | null>;
}

export type EntitlementOverviewRepoQuery = EntitlementOverviewQuery & { readable: ReadScope };

export interface EntitlementOverviewRecord extends Entitlement {
  target: Omit<EntitlementTarget, 'title'> & { title: string };
  profile: OrgUserProfile;
}

export interface AdminReportRepository {
  overview(orgId: string): Promise<OverviewStats>;
  enrollments(orgId: string, days: number): Promise<EnrollmentPoint[]>;
  courseAnalytics(orgId: string, courseId: string): Promise<CourseAnalytics | null>;
  courseEnrollments(
    orgId: string,
    courseId: string,
    days: number,
  ): Promise<CourseEnrollmentPoint[] | null>;
  courseLearnerCounts(
    orgId: string,
    courseId: string,
  ): Promise<Record<LearnerGrantStatus, number> | null>;
  courseLearners(
    orgId: string,
    courseId: string,
    query: CourseLearnersQuery,
  ): Promise<Page<CourseLearner> | null>;
  entitlements(
    orgId: string,
    query: EntitlementOverviewRepoQuery,
  ): Promise<Page<EntitlementOverviewRecord>>;
  downloadAccessCount(orgId: string, downloadId: string): Promise<number | null>;
  downloadFileTotals(orgId: string, downloadId: string): Promise<DownloadFileTotals | null>;
  downloadFiles(
    orgId: string,
    downloadId: string,
    query: LinkedFilesQuery,
  ): Promise<Page<DownloadAsset & ReadyFile> | null>;
  eventFiles(
    orgId: string,
    eventId: string,
    query: LinkedFilesQuery,
  ): Promise<Page<EventAsset & ReadyFile>>;
  communitySpaceCount(orgId: string, communityId: string): Promise<number | null>;
  communityAccessCount(orgId: string, communityId: string): Promise<number | null>;
  studentAnalytics(orgId: string, id: string): Promise<StudentAnalytics | null>;
  communityAnalytics(orgId: string, communityId: string): Promise<CommunityAnalytics | null>;
  eventAnalytics(
    orgId: string,
    eventId: string,
    startsAt: Date,
  ): Promise<Omit<EventAnalytics, 'capacity'>>;
}
