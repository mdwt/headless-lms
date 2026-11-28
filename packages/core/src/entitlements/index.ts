// entitlements context — public surface. Re-export only what other contexts may use.
export { EntitlementsServiceImpl } from './service.js';
export { entitlementEvents } from './events.js';
export { opensSpace, seesSpace } from './rules.js';
export { GRANTS_EXPIRE_JOB, entitlementsJobs, entitlementsRecurringJobs } from './jobs.js';
export type {
  AccessFacts,
  CommunityAccessReader,
  EndingGrant,
  EndingGrantKey,
  EntitlementNotice,
  EntitlementsService,
  EntitlementsRepository,
  GrantKey,
  GrantsQuery,
  GrantTarget,
  InsertSpaceMemberInput,
  OpenableSpace,
  InsertGrantInput,
  PeopleReader,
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
  SpaceSummary,
  ContentReader,
} from './ports.js';
export type {
  Entitlement,
  EntitlementStatus,
  EntitlementsQuery,
  GrantEntitlementInput,
  GrantSource,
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
