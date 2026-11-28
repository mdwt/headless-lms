// reporting/admin — read models for the admin app. Framework-free.
import type { ContentType, OrgUserProfile, OrgUserStatus } from '../../types/index.js';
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
  enrolled: number;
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
  lastActiveAt: string | null;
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

export type CourseLearnerSort =
  | 'name'
  | '-name'
  | 'grantedAt'
  | '-grantedAt'
  | 'lastActivityAt'
  | '-lastActivityAt'
  | 'progress'
  | '-progress';

export interface CourseLearnersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  status?: LearnerGrantStatus | undefined;
  sort?: CourseLearnerSort | undefined;
}

export type CourseLearnerRow = Omit<CourseLearner, 'firstName' | 'lastName' | 'email' | 'image'>;

export interface CourseLearnersPage<T = CourseLearner> extends Page<T> {
  counts: Record<LearnerGrantStatus, number>;
}

export interface CommunityMembersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  notInSpace?: string | undefined;
}

export type SpacePlacementStatus = 'requested' | 'invited' | 'active' | 'revoked';

export interface SpaceRosterQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  status?: SpacePlacementStatus | undefined;
}

export interface SpaceRosterEntry extends Pick<
  OrgUserProfile,
  'id' | 'firstName' | 'lastName' | 'email' | 'image'
> {
  placementId: string;
  status: SpacePlacementStatus;
  source: 'request' | 'invite' | 'manual';
  createdAt: string;
  updatedAt: string;
}

export type SpaceRosterRow = Omit<SpaceRosterEntry, 'firstName' | 'lastName' | 'email' | 'image'>;

export interface SpaceRosterPage<T = SpaceRosterEntry> extends Page<T> {
  counts: Record<SpacePlacementStatus, number>;
}

export interface StudentsQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: string | undefined;
  withoutAccessTo?: string | undefined;
}

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}
