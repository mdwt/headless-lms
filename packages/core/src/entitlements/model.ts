// entitlements context — domain entities & DTOs, owned by @headless-lms/core/types.
import type { EventAttendeeSource, OrgUserProfile, Person } from '../types/index.js';
import type { SortKey } from '../types/schemas/shared.js';

export type {
  ContentType,
  EntitlementStatus,
  Entitlement,
  EntitlementListItem,
  EntitlementSort,
  EntitlementTarget,
  EntitlementsQuery,
  GrantEntitlementInput,
  GrantSource,
  Page,
  MemberSpaceMemberSort,
  SpaceMember,
  SpaceMemberSort,
  SpaceMemberSource,
  SpaceMemberStatus,
} from '../types/index.js';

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

export const MEMBER_EVENT_ATTENDEE_SORTS = ['grantedAt', 'name'] as const;
export type MemberEventAttendeeSort = SortKey<(typeof MEMBER_EVENT_ATTENDEE_SORTS)[number]>;

export interface MemberEventAttendeesQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: MemberEventAttendeeSort | undefined;
}

export interface EventAttendeePerson {
  orgUserId: string;
  source: EventAttendeeSource;
  grantedAt: Date;
  profile: OrgUserProfile;
}
