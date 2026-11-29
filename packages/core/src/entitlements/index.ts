// entitlements context — public surface. Re-export only what other contexts may use.
export { EntitlementsServiceImpl } from './service.js';
export type { EntitlementsServiceParams } from './service.js';
export { entitlementEvents } from './events.js';
export { opensSpace, seesSpace } from './rules.js';
export { GRANTS_EXPIRE_JOB, entitlementsJobs, entitlementsRecurringJobs } from './jobs.js';
export { EVENT_ATTENDEE_SORTS, MEMBER_EVENT_ATTENDEE_SORTS } from './model.js';
export type {
  AccessFacts,
  AttendeesPageQuery,
  CommunityAccessReader,
  EndingGrant,
  EndingGrantKey,
  EntitlementNotice,
  EntitlementsService,
  EntitlementsRepository,
  GrantKey,
  GrantListRow,
  GrantsQuery,
  GrantTarget,
  InsertSpaceMemberInput,
  OpenableSpace,
  InsertGrantInput,
  PermissionHolders,
  RevokeGrantInput,
  SpaceAccessRule,
  SpaceMembersQuery,
  SpaceMemberListQuery,
  MemberSpaceMemberListQuery,
  SpaceMemberPerson,
  SpaceMemberRow,
  MemberSpaceMemberRow,
  SpaceMemberCounts,
  SpaceMemberWithProfile,
  SpaceOpenerRoles,
  SpaceSummary,
  ContentReader,
} from './ports.js';
export type {
  AdminEventAttendee,
  Entitlement,
  EntitlementStatus,
  EntitlementsQuery,
  EventAttendeePerson,
  EventAttendeeSort,
  EventAttendeesQuery,
  GrantEntitlementInput,
  GrantSource,
  MemberEventAttendeeSort,
  MemberEventAttendeesQuery,
  Page,
  MemberSpaceMemberSort,
  SpaceMember,
  SpaceMemberSort,
  SpaceMemberSource,
  SpaceMemberStatus,
} from './model.js';
export type {
  EntitlementCreated,
  EntitlementUpdated,
  EntitlementDeleted,
  EntitlementExpired,
  EntitlementEndingSoon,
  SpaceMemberCreated,
  SpaceMemberUpdated,
  SpaceMemberDeleted,
  EntitlementEvent,
} from './events.js';
