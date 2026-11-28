// reporting/admin — ports.
import type { Actor, EffectivePermissions } from '../../shared/actor.js';
import type { OrganizationService } from '../../organizations/index.js';
import type {
  CommunityAnalytics,
  CommunityMember,
  CommunityMembersQuery,
  CourseAnalytics,
  CourseEnrollmentPoint,
  CourseLearnerRow,
  CourseLearnersPage,
  CourseLearnersQuery,
  EnrollmentPoint,
  EventAnalytics,
  EventAttendee,
  EventAttendeeRow,
  OverviewStats,
  Page,
  SpaceRosterPage,
  SpaceRosterQuery,
  SpaceRosterRow,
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
  ): Promise<CourseLearnersPage>;
  listStudents(query: StudentsQuery, actor: Actor): Promise<Page<Student>>;
  getStudent(id: string, actor: Actor): Promise<Student>;
  studentAnalytics(id: string, actor: Actor): Promise<StudentAnalytics>;
  communityAnalytics(communityId: string, actor: Actor): Promise<CommunityAnalytics>;
  communityMembers(
    communityId: string,
    query: CommunityMembersQuery,
    actor: Actor,
  ): Promise<Page<CommunityMember>>;
  spaceRoster(
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery,
    actor: Actor,
  ): Promise<SpaceRosterPage>;
  eventAttendees(
    eventId: string,
    query: { page: number; pageSize: number },
    actor: Actor,
  ): Promise<Page<EventAttendee>>;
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
  ): Promise<CourseLearnersPage<CourseLearnerRow> | null>;
  /** Active and invited org users with no org assignment, except those in `invitedTeam`. */
  listStudents(
    orgId: string,
    query: StudentsQuery & { people?: string[]; invitedTeam?: string[] },
  ): Promise<Page<StudentRow>>;
  listTeamInviteEmails(orgId: string, memberRoleKey: string): Promise<string[]>;
  getStudent(orgId: string, id: string): Promise<StudentRow | null>;
  studentAnalytics(orgId: string, id: string): Promise<StudentAnalytics | null>;
  communityAnalytics(orgId: string, communityId: string): Promise<CommunityAnalytics | null>;
  communityMembers(
    orgId: string,
    communityId: string,
    query: CommunityMembersQuery & { excluding?: string[]; people: string[] },
  ): Promise<Page<string> | null>;
  spaceRoster(
    orgId: string,
    communityId: string,
    spaceId: string,
    query: SpaceRosterQuery & { excluding: string[]; people?: string[] },
  ): Promise<SpaceRosterPage<SpaceRosterRow> | null>;
  eventAttendees(
    orgId: string,
    eventId: string,
    page: { page: number; pageSize: number },
  ): Promise<Page<EventAttendeeRow>>;
  eventAnalytics(
    orgId: string,
    eventId: string,
    startsAt: Date,
  ): Promise<Omit<EventAnalytics, 'capacity'>>;
}
