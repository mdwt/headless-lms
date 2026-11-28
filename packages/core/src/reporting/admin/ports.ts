// reporting/admin — ports.
import type { Actor, EffectivePermissions } from '../../shared/actor.js';
import type { OrganizationService } from '../../organizations/index.js';
import type { ReadyFile } from '../../assets/index.js';
import type {
  DownloadAsset,
  DownloadFile,
  EventAsset,
  EventFile,
  LinkedFilesQuery,
} from '../../types/index.js';
import type {
  CommunityAnalytics,
  CommunityMember,
  CommunityMembersQuery,
  CommunityModerationCounts,
  CommunitySummary,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CommentCounts,
  CourseLearner,
  CourseLearnerRow,
  CourseLearnersQuery,
  CourseSummary,
  DownloadFileTotals,
  DownloadSummary,
  LearnerGrantStatus,
  EnrollmentPoint,
  AdminEventAttendee,
  EventAnalytics,
  EventAttendeeRow,
  EventAttendeesQuery,
  OverviewStats,
  Page,
  Student,
  StudentAnalytics,
  StudentRow,
  StudentsQuery,
} from './model.js';

export interface AdminReportService {
  overview(actor: Actor): Promise<OverviewStats>;
  enrollments(days: number, actor: Actor): Promise<EnrollmentPoint[]>;
  courseAnalytics(courseId: string, actor: Actor): Promise<CourseAnalytics>;
  courseEnrollments(courseId: string, days: number, actor: Actor): Promise<CourseEnrollmentPoint[]>;
  courseLearners(
    courseId: string,
    query: CourseLearnersQuery,
    actor: Actor,
  ): Promise<Page<CourseLearner>>;
  courseSummary(courseId: string, actor: Actor): Promise<CourseSummary>;
  downloadSummary(downloadId: string, actor: Actor): Promise<DownloadSummary>;
  downloadFiles(
    downloadId: string,
    query: LinkedFilesQuery,
    actor: Actor,
  ): Promise<Page<DownloadFile>>;
  eventFiles(eventId: string, query: LinkedFilesQuery, actor: Actor): Promise<Page<EventFile>>;
  communitySummary(communityId: string, actor: Actor): Promise<CommunitySummary>;
  listStudents(query: StudentsQuery, actor: Actor): Promise<Page<Student>>;
  getStudent(id: string, actor: Actor): Promise<Student>;
  studentAnalytics(id: string, actor: Actor): Promise<StudentAnalytics>;
  communityAnalytics(communityId: string, actor: Actor): Promise<CommunityAnalytics>;
  communityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    actor: Actor,
  ): Promise<Page<CommunityMember>>;
  eventAttendees(
    eventId: string,
    query: EventAttendeesQuery,
    actor: Actor,
  ): Promise<Page<AdminEventAttendee>>;
  eventAnalytics(eventId: string, actor: Actor): Promise<EventAnalytics>;
}

export interface PermissionsReader {
  permissionsOfMany(
    orgId: string,
    orgUserIds: string[],
  ): Promise<Map<string, EffectivePermissions>>;
}

export type PeopleReader = Pick<
  OrganizationService,
  'getOrgUserProfilesByIds' | 'listOrgUserIds' | 'getOrgUsersByEmails'
>;

export interface CommentCountsReader {
  commentCounts(courseId: string, actor: Actor): Promise<CommentCounts>;
}

export interface ModerationCountsReader {
  moderationCounts(communityId: string, actor: Actor): Promise<CommunityModerationCounts | null>;
}

export interface SpaceOpenersReader {
  everySpaceOpeners(orgId: string, communityId: string): Promise<string[]>;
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
  courseLearners(
    orgId: string,
    courseId: string,
    query: CourseLearnersQuery & { people?: string[] },
  ): Promise<Page<CourseLearnerRow> | null>;
  courseLearnerCounts(
    orgId: string,
    courseId: string,
  ): Promise<Record<LearnerGrantStatus, number> | null>;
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
  /** Active and invited org users with no org assignment, except those in `invitedTeam`. */
  listStudents(
    orgId: string,
    query: StudentsQuery & { people?: string[]; invitedTeam?: string[] },
  ): Promise<Page<StudentRow> | null>;
  listTeamInviteEmails(orgId: string, memberRoleKey: string): Promise<string[]>;
  getStudent(orgId: string, id: string): Promise<StudentRow | null>;
  studentAnalytics(orgId: string, id: string): Promise<StudentAnalytics | null>;
  communityAnalytics(orgId: string, communityId: string): Promise<CommunityAnalytics | null>;
  communityMembers(
    orgId: string,
    communityId: string,
    query: CommunityMembersQuery & { excluding?: string[]; people: string[] },
  ): Promise<Page<string> | null>;
  spaceInCommunity(orgId: string, communityId: string, spaceId: string): Promise<boolean>;
  eventAttendees(
    orgId: string,
    eventId: string,
    query: EventAttendeesQuery & { people?: string[] },
  ): Promise<Page<EventAttendeeRow>>;
  eventAnalytics(
    orgId: string,
    eventId: string,
    startsAt: Date,
  ): Promise<Omit<EventAnalytics, 'capacity'>>;
}
