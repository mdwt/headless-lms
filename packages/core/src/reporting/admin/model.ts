// reporting/admin — read models for the admin app. Framework-free.
import type { LearnerGrantStatus } from '../../entitlements/index.js';

export type { EventAnalytics } from '../../types/index.js';
export type { LearnerGrantStatus } from '../../entitlements/index.js';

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
