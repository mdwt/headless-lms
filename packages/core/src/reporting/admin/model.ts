// reporting/admin — read models for the admin app. Framework-free.
import type {
  ContentType,
  EventAttendeeSource,
  OrgUserProfile,
  OrgUserStatus,
  Person,
} from '../../types/index.js';
import type { SortKey } from '../../types/schemas/shared.js';
import type { ItemRole } from '../../organizations/index.js';

export type { EventAnalytics, EventAttendee } from '../../types/index.js';
export type { EventAttendeeRow } from '../events/index.js';

export interface SpacePostCount {
  spaceId: string;
  count: number;
}

export interface PostCommentCount {
  postId: string;
  count: number;
}

export interface CommunityAnalytics {
  memberCount: number;
  activeMembers: number;
  postsPerSpace: SpacePostCount[];
  commentsPerPost: PostCommentCount[];
  messagesSent: number;
  flagsRaised: number;
  flagsResolved: number;
  grantsLapsed: number;
  grantsRenewed: number;
}

export interface OverviewStats {
  publishedCourses: number;
  draftCourses: number;
  activeStudents: number;
  expiringSoon: number;
  upcomingEvents: number;
}

export interface EnrollmentPoint {
  date: string;
  count: number;
}

export interface CourseActivityEngagement {
  activityId: string;
  title: string;
  moduleId: string;
  moduleTitle: string;
  started: number;
  completed: number;
}

export interface CourseAnalytics {
  started: number;
  completed: number;
  /** Mean of each cohort member's completed-activities percentage (0–100). */
  avgProgress: number;
  activities: CourseActivityEngagement[];
}

export interface CourseEnrollmentPoint {
  date: string;
  count: number;
}

export interface Student extends Pick<
  OrgUserProfile,
  'id' | 'firstName' | 'lastName' | 'email' | 'image'
> {
  /** As typed on the invite form. `name` is the composed rendering name and
   *  drifts once the person edits their own profile; these are what the admin
   *  edits. Null for anyone who arrived by self-signup. */
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  entitlementCount: number;
  avgProgress: number;
  /** `invited` until they accept — the admin added them, they have not arrived. */
  status: OrgUserStatus;
  joinedAt: string;
  lastActivityAt: string | null;
  /** The roles they hold on content items. */
  items: ItemRole[];
}

export interface StudentItem {
  contentId: string;
  contentType: ContentType;
  title: string;
}

export interface StudentRow extends Omit<
  Student,
  'items' | 'firstName' | 'lastName' | 'email' | 'image'
> {
  items: StudentItem[];
}

export interface StudentCourseProgress {
  courseId: string;
  title: string;
  /** Published activities in the course. */
  totalActivities: number;
  completedActivities: number;
  /** 0–100, completed published activities over the total. */
  progress: number;
  startedAt: string | null;
  lastActivityAt: string | null;
  completedAt: string | null;
}

export interface StudentAnalytics {
  enrolled: number;
  started: number;
  completed: number;
  /** Mean of the per-course progress percentages (0–100). */
  avgProgress: number;
  courses: StudentCourseProgress[];
}

export interface CommunityMember extends Pick<
  OrgUserProfile,
  'id' | 'firstName' | 'lastName' | 'email' | 'image'
> {
  team: boolean;
  roleName: string | null;
  opensEverySpace: boolean;
}

export type LearnerGrantStatus = 'active' | 'expired' | 'revoked';

export interface CourseLearner extends Pick<
  OrgUserProfile,
  'id' | 'firstName' | 'lastName' | 'email' | 'image'
> {
  status: LearnerGrantStatus;
  source: string;
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  totalActivities: number;
  completedActivities: number;
  progress: number;
  lastActivityAt: string | null;
  completedAt: string | null;
}

export const COURSE_LEARNER_SORTS = [
  'name',
  'email',
  'grantedAt',
  'lastActivityAt',
  'progress',
] as const;
export type CourseLearnerSort = SortKey<(typeof COURSE_LEARNER_SORTS)[number]>;

export interface CourseLearnersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  status?: LearnerGrantStatus | undefined;
  sort?: CourseLearnerSort | undefined;
}

export type CourseLearnerRow = Omit<CourseLearner, 'firstName' | 'lastName' | 'email' | 'image'>;

export interface CourseSummary {
  learners: Record<LearnerGrantStatus, number> | null;
  comments: CommentCounts | null;
}

export interface DownloadSummary {
  people: number | null;
  files: number | null;
  size: number | null;
}

export interface SpaceModerationCounts {
  spaceId: string;
  pendingPosts: number;
  flaggedPosts: number;
  flaggedComments: number;
}

export interface CommunityModerationCounts {
  spaces: SpaceModerationCounts[];
  flaggedMessages: number;
}

export interface CommunitySummary {
  spaces: number | null;
  members: number | null;
  moderation: CommunityModerationCounts | null;
}

export interface DownloadFileTotals {
  files: number;
  size: number;
}

export interface CommentCounts {
  pending: number;
  published: number;
  removed: number;
  reported: number;
}

export const COMMUNITY_MEMBER_SORTS = ['name', 'email'] as const;
export type CommunityMemberSort = SortKey<(typeof COMMUNITY_MEMBER_SORTS)[number]>;

export interface CommunityMembersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: CommunityMemberSort | undefined;
  notInSpace?: string | undefined;
}

export const STUDENT_SORTS = [
  'name',
  'email',
  'joinedAt',
  'lastActivityAt',
  'avgProgress',
  'entitlementCount',
] as const;
export type StudentSort = SortKey<(typeof STUDENT_SORTS)[number]>;

export interface StudentsQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: StudentSort | undefined;
  withoutAccessTo?: string | undefined;
}

export const EVENT_ATTENDEE_SORTS = ['grantedAt', 'name', 'email'] as const;
export type EventAttendeeSort = SortKey<(typeof EVENT_ATTENDEE_SORTS)[number]>;

export interface EventAttendeesQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: EventAttendeeSort | undefined;
}

export interface AdminEventAttendee {
  person: Person;
  source: EventAttendeeSource;
  grantedAt: Date;
}

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}
