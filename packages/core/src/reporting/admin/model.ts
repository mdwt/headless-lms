// reporting/admin — read models for the admin app. Framework-free.
import type { ContentType, Entitlement, OrgUserProfile, Person } from '../../types/index.js';
import type { SortKey } from '../../types/schemas/shared.js';

export type { EventAnalytics } from '../../types/index.js';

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

export interface EntitlementTarget {
  type: ContentType | 'bundle';
  id: string;
  /** Null when the caller cannot read the product or bundle. */
  title: string | null;
}

export interface EntitlementOverviewRow extends Entitlement {
  person: Person;
  target: EntitlementTarget;
}

export const ENTITLEMENT_OVERVIEW_SORTS = [
  'grantedAt',
  'expiresAt',
  'status',
  'source',
  'name',
  'email',
  'title',
] as const;
export type EntitlementOverviewSort = SortKey<(typeof ENTITLEMENT_OVERVIEW_SORTS)[number]>;

export interface EntitlementOverviewQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: EntitlementOverviewSort | undefined;
  status?: LearnerGrantStatus[] | undefined;
  source?: string[] | undefined;
  orgUserId?: string | undefined;
  contentId?: string | undefined;
  bundleId?: string | undefined;
  type?: ContentType | undefined;
}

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

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}
