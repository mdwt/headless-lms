// organizations context — public surface.
export { OrganizationServiceImpl } from './service.js';
export type { OrganizationServiceParams, InviteUrls } from './service.js';
export { OrgNotificationCategories } from './notification-categories.js';
export { OrgApps, servesCommunity } from './apps.js';
export { NotificationCatalog } from './notification-catalog.js';
export type {
  NotificationCatalogParams,
  NotificationCatalogService,
} from './notification-catalog.js';
export { organizationEvents } from './events.js';
export { ORGANIZATION_SETTINGS_NAMESPACE } from './settings.js';
export { organizationsQueryAccess } from './queries.js';
export type { OrganizationsQueries, RolesScope } from './queries.js';
export { orgRoleSet } from './role-set.js';
export type { OrgRoleSet } from './role-set.js';
export { actorWith } from './testing.js';
export type { ActorShape } from './testing.js';

export type {
  OrganizationService,
  OrgUsersQuery,
  ContentItemReader,
  OrgAdmin,
  ApiKeys,
  Accounts,
  StoredApiKey,
  NewApiKey,
  CallerLimit,
  PlatformAccount,
  PlatformOrganization,
  PlatformOrganizationDetails,
  PlatformOrganizationInput,
  UpdatePlatformOrganizationInput,
  PlatformAccountInOrganization,
  PlatformAccountInOrganizationInput,
  PersonInOrganization,
  GrantReader,
  TransferOwnershipInput,
  CreateApiKeyInput,
  OrganizationsWriteScope,
  OrganizationsUnitOfWork,
  AuthHeaders,
  AuthOrganization,
  OrganizationsRepository,
  ActorFacts,
  CallerFacts,
  ResolvedCaller,
  NewOrganizationRow,
  NewInviteRow,
  Invitee,
  CreatedInvite,
  AppAt,
  AppLookup,
  LinkDomain,
} from './ports.js';
export type { Organization, OrganizationMetadata, OrgUser, Invite } from './model.js';
export { InviteError, OrganizationRuleError } from './members.js';
export type {
  CreateRoleInput,
  InviteDetails,
  UpdateRoleInput,
  ViewerPermissions,
} from './members.js';
export type {
  OrganizationId,
  OrgUserId,
  InviteId,
  CreateOrganizationInput,
  NewOrganizationInput,
  UpdateOrganizationInput,
  AddOrgUserInput,
  CreateInviteInput,
  AcceptInviteInput,
  CreateOrgUserInput,
  UpdateOrgUserInput,
  OrgUserStatus,
} from './types.js';
export type {
  OrganizationEvent,
  OrganizationCreated,
  OrganizationUpdated,
  OrganizationDeleted,
  OrgUserLinked,
  OrgUserDeleted,
  OrgUserUpdated,
  InviteCreated,
  InviteAccepted,
  InviteCanceled,
  StudentCreated,
  StudentDeleted,
  StudentLinked,
  RoleUpdated,
  RoleCreated,
  RoleDeleted,
  RoleAssigned,
  RoleUnassigned,
  OwnershipTransferred,
} from './events.js';
export {
  PERMISSIONS,
  ALL_PERMISSIONS,
  isPermission,
  fitsLevels,
  withImplied,
  permissionList,
} from './permissions.js';
export type { PermissionDefinition, PermissionGroup, PermissionListEntry } from './permissions.js';
export {
  DEFAULT_ROLES,
  defaultHolders,
  OWNER_ROLE_KEY,
  MEMBER_ROLE_KEY,
  RoleSetError,
  validateRoleSet,
} from './default-roles.js';
export type { RoleDefinition } from './default-roles.js';
export { catalogOf, resolveRole, resolveOrgRoles, isSystemRole } from './org-roles.js';
export type { OrgRole, StoredOrgRole, RoleCatalog } from './org-roles.js';
export {
  ResolvedPermissions,
  resolvePermissions,
  systemPermissions,
} from './effective-permissions.js';
export type { AssignmentRow, ResolveInput } from './effective-permissions.js';
