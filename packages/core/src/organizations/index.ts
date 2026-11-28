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
export { actorWith } from './testing.js';
export { personOf } from './person.js';
export { readScopeOf, readsContent } from './content-read.js';
export type { ReadScope } from './content-read.js';
export type { ActorShape } from './testing.js';

export type {
  OrganizationService,
  OrgUsersQuery,
  ContentItemReader,
  OrgAdmin,
  ApiKeys,
  Accounts,
  ApiKeyRole,
  StoredApiKey,
  NewApiKey,
  CallerLimit,
  PlatformAccount,
  PlatformOrganization,
  PlatformOrganizationDetails,
  PlatformOrganizationInput,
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
  CreatedInvite,
  AppAt,
  AppLookup,
  LinkDomain,
} from './ports.js';
export type {
  Organization,
  OrganizationMetadata,
  OrgUser,
  OrgUserProfile,
  Invite,
} from './model.js';
export type { Person } from '../types/index.js';
export {
  API_KEY_ROLE_SORTS,
  API_KEY_SORTS,
  COMMUNITY_MEMBER_SORTS,
  CONNECTED_APP_SORTS,
  InviteError,
  OrganizationRuleError,
  ROLE_HOLDER_SORTS,
  ROLE_SORTS,
  STUDENT_SORTS,
  TEAM_SORTS,
} from './members.js';
export type {
  ApiKeyRoleSort,
  ApiKeyRolesQuery,
  ApiKeySort,
  ApiKeySortField,
  ApiKeysQuery,
  AssignmentView,
  ConnectedAppSort,
  ConnectedAppSortField,
  ConnectedAppsQuery,
  PersonRolesQuery,
  RoleSort,
  RoleSortField,
  RolesQuery,
  RoleHolder,
  RoleHolderSort,
  RoleHolderSortField,
  RoleHoldersQuery,
  CreateRoleInput,
  InviteDetails,
  ItemRole,
  Member,
  MemberStatus,
  MembersQuery,
  CommunityMember,
  CommunityMemberPageQuery,
  CommunityMemberRecord,
  CommunityMemberSort,
  CommunityMembersQuery,
  DirectoryEntry,
  DirectoryPageQuery,
  DirectoryQuery,
  DirectoryRecord,
  DirectoryRow,
  HolderPageQuery,
  HolderRecord,
  Student,
  StudentPageQuery,
  StudentRecord,
  StudentSort,
  StudentsQuery,
  TeamPageQuery,
  TeamRecord,
  TeamSort,
  TeamSortField,
  Page,
  RoleView,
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
export type { AssignmentRow, ResolveInput, RoleKeys } from './effective-permissions.js';
