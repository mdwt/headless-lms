// entitlements context — public surface. Re-export only what other contexts may use.
export { EntitlementsServiceImpl } from './service.js';
export { entitlementEvents } from './events.js';
export { opensSpace, seesSpace } from './rules.js';
export { entitlementsQueryAccess } from './queries.js';
export type {
  CommunityPeopleScope,
  EnrollmentSeriesScope,
  EntitlementsQueries,
  GrantScope,
  GrantsScope,
  ItemPeople,
  ItemPeopleReach,
} from './queries.js';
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
  GrantTarget,
  InsertSpaceMemberInput,
  OpenableSpace,
  InsertGrantInput,
  PermissionHolders,
  RevokeGrantInput,
  SpaceAccessRule,
  ContentReader,
} from './ports.js';
export type {
  Entitlement,
  EntitlementStatus,
  GrantEntitlementInput,
  GrantSource,
  Page,
  SpaceMember,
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
