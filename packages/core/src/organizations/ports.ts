import type {
  Invite,
  Organization,
  OrganizationMetadata,
  OrgUser,
  OrgUserProfile,
} from './model.js';
import type {
  ApiKeyRolesQuery,
  ApiKeysQuery,
  ConnectedAppsQuery,
  PersonRolesQuery,
  RolesQuery,
  RoleHolder,
  AssignmentView,
  CreateRoleInput,
  InviteDetails,
  Member,
  MembersQuery,
  OrgUserIdsQuery,
  Page,
  RoleHolderSortField,
  RoleHoldersQuery,
  TeamSortField,
  RoleView,
  UpdateRoleInput,
  ViewerPermissions,
} from './members.js';
import type { OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type { Actor, EffectivePermissions } from '../shared/actor.js';
import type {
  ApiKeySummary,
  App,
  AppsQuery,
  UpdateAppInput,
  ConnectedApp,
  ContentType,
  CreatedApiKey,
  OrgUserStatus,
  Permission,
  RoleAssignment,
} from '../types/index.js';
import type { AssignmentRow } from './effective-permissions.js';
import type { StoredOrgRole } from './org-roles.js';
import type { PermissionListEntry } from './permissions.js';
import type {
  AcceptInviteInput,
  AddOrgUserInput,
  CreateInviteInput,
  CreateOrganizationInput,
  CreateOrgUserInput,
  NewOrganizationInput,
  UpdateOrganizationInput,
  UpdateOrgUserInput,
} from './types.js';

/** An invite just made, with the invited person's org user. */
export type CreatedInvite = Invite & { orgUserId: string };

export type { AuthHeaders } from '../identity/index.js';
import type { AuthHeaders } from '../identity/index.js';
import type { ContentServicePort } from '../content/index.js';

export interface TransferOwnershipInput {
  newOwnerOrgUserId: string;
  previousOwnerRoleKey?: string | undefined;
}

export interface CreateApiKeyInput {
  name: string;
  role: string;
  expiresInDays?: number | undefined;
}

export interface ApiKeyRole {
  key: string;
  name: string;
  description: string;
}

export type CallerLimit = { scopes: readonly Permission[] } | { roleKey: string };

export interface PlatformOrganizationInput {
  name: string;
  slug?: string | undefined;
  metadata?: OrganizationMetadata | undefined;
}

export type PlatformOrganizationDetails = AuthOrganization & {
  metadata: OrganizationMetadata;
};

export type SessionOrganization = { refused: true } | { refused: false; orgId: string | null };

export interface AppAt {
  app: App;
  organization: Pick<Organization, 'id' | 'externalId' | 'name' | 'slug'>;
}

export interface AppLookup {
  organization: Pick<Organization, 'name'>;
  app: Pick<App, 'name' | 'courses' | 'community'>;
}

export type LinkDomain = { refused: true } | { refused: false; domain: string | null };

export interface PlatformOrganization {
  organization: PlatformOrganizationDetails;
  apiKey: CreatedApiKey;
}

export interface PlatformAccount {
  email: string;
  name: string;
}

export interface OrganizationService {
  createOrganization(
    input: { name: string; slug?: string | undefined },
    headers: AuthHeaders,
  ): Promise<AuthOrganization>;
  provisionOrganization(input: CreateOrganizationInput): Promise<Organization>;
  updateOrganization(input: UpdateOrganizationInput, actor: Actor): Promise<Organization>;
  deleteOrganization(id: string): Promise<Organization>;
  addOrgUser(input: AddOrgUserInput): Promise<OrgUser>;
  removeOrgUser(orgId: string, userId: string): Promise<OrgUser | null>;
  getByExternalId(externalId: string): Promise<Organization | null>;
  getBySlug(slug: string): Promise<Organization | null>;
  getById(id: string): Promise<Organization | null>;
  portalIdentity(id: string): Promise<Pick<Organization, 'id' | 'name' | 'slug'>>;
  getOrgUser(orgId: string, userId: string): Promise<OrgUser | null>;
  getOrgUserById(orgId: string, id: string): Promise<OrgUser | null>;
  getOrgUsersByIds(orgId: string, ids: string[]): Promise<OrgUser[]>;
  getOrgUsersByUserIds(orgId: string, userIds: string[]): Promise<OrgUser[]>;
  getOrgUsersByEmails(orgId: string, emails: string[]): Promise<OrgUser[]>;
  getOrgUserProfilesByIds(orgId: string, ids: string[]): Promise<OrgUserProfile[]>;
  listOrgUserIds(orgId: string, query: OrgUserIdsQuery): Promise<string[]>;
  orgIds(): Promise<string[]>;

  appOfPerson(email: string, domains: readonly string[]): Promise<App | null>;
  sessionOrganization(
    person: { id: string; email: string },
    domains: readonly string[],
  ): Promise<SessionOrganization>;
  acceptsSession(at: AppAt, authOrgId: string): boolean;
  acceptsSwitch(at: AppAt, to: { id?: string | null; slug?: string }): boolean;
  linkDomain(email: string, returnTo: string | null, named: readonly string[]): Promise<LinkDomain>;

  actorFor(orgId: string, orgUserId: string, limit?: CallerLimit): Promise<Actor | null>;
  resolveCaller(
    authOrgId: string,
    authUserId: string,
    limit?: CallerLimit,
  ): Promise<ResolvedCaller | null>;
  systemActor(orgId: string): Actor;
  permissionsOfMany(
    orgId: string,
    orgUserIds: string[],
  ): Promise<Map<string, EffectivePermissions>>;
  holders(orgId: string, permission: Permission, on?: string): Promise<string[]>;
  permissionList(): PermissionListEntry[];
  viewerPermissions(actor: Actor): ViewerPermissions;
  auditRoleKeys(): Promise<number>;

  listRoles(query: RolesQuery, actor: Actor): Promise<Page<RoleView>>;
  getRole(key: string, actor: Actor): Promise<RoleView>;
  updateRole(key: string, input: UpdateRoleInput, actor: Actor): Promise<RoleView>;
  createRole(input: CreateRoleInput, actor: Actor): Promise<RoleView>;
  resetRole(key: string, actor: Actor): Promise<RoleView>;
  deleteRole(key: string, actor: Actor): Promise<void>;

  listTeam(query: MembersQuery, actor: Actor): Promise<Page<Member>>;
  listAssignments(
    orgUserId: string,
    query: PersonRolesQuery,
    actor: Actor,
  ): Promise<Page<AssignmentView>>;
  listAssignmentsOn(
    contentId: string,
    query: RoleHoldersQuery,
    actor: Actor,
  ): Promise<Page<RoleHolder>>;
  setOrgRole(orgUserId: string, roleKey: string, actor: Actor): Promise<AssignmentView[]>;
  assignRole(
    orgUserId: string,
    contentId: string,
    roleKey: string,
    actor: Actor,
  ): Promise<AssignmentView[]>;
  unassignRole(orgUserId: string, contentId: string, actor: Actor): Promise<AssignmentView[]>;
  removePerson(orgUserId: string, actor: Actor): Promise<void>;
  transferOwnership(input: TransferOwnershipInput, actor: Actor): Promise<void>;

  createInvite(
    input: CreateInviteInput,
    actor: Actor,
    inviterUserId: string,
  ): Promise<CreatedInvite>;
  resendInvite(
    orgUserId: string,
    actor: Actor,
    inviterUserId: string,
    domain?: string,
  ): Promise<void>;
  cancelInvite(orgUserId: string, actor: Actor): Promise<void>;
  peekInvite(token: string): Promise<Invite | null>;
  describeInvite(token: string, at: AppAt | null): Promise<InviteDetails>;
  acceptInvite(input: AcceptInviteInput, headers: AuthHeaders): Promise<OrgUser>;

  listApiKeys(query: ApiKeysQuery, actor: Actor): Promise<Page<ApiKeySummary>>;
  listApiKeyRoles(query: ApiKeyRolesQuery, actor: Actor): Promise<Page<ApiKeyRole>>;
  createApiKey(input: CreateApiKeyInput, actor: Actor): Promise<CreatedApiKey>;
  deleteApiKey(keyId: string, actor: Actor): Promise<void>;
  listConnectedApps(query: ConnectedAppsQuery, actor: Actor): Promise<Page<ConnectedApp>>;
  revokeConnectedApp(clientId: string, actor: Actor): Promise<void>;

  createPlatformOrganization(input: PlatformOrganizationInput): Promise<PlatformOrganization>;
  createPlatformApiKey(orgId: string, name: string): Promise<CreatedApiKey>;
  getPlatformOrganization(slug: string): Promise<PlatformOrganizationDetails>;
  isPlatformAccount(email: string): boolean;
}

export interface ActorFacts {
  orgUserId: string;
  status: OrgUser['status'];
  assignments: AssignmentRow[];
  storedRoles: StoredOrgRole[];
}

export interface CallerFacts {
  orgId: string;
  userId: string | null;
  orgUser: ActorFacts | null;
}

export interface ResolvedCaller {
  orgId: string;
  userId: string | null;
  orgUserId: string | null;
  actor: Actor | null;
}

export interface OrgUsersQuery {
  status?: OrgUserStatus | undefined;
  ids?: string[] | undefined;
  userIds?: string[] | undefined;
}

export interface TeamRow {
  id: string;
  userId: string;
  status: OrgUser['status'];
  joinedAt: Date;
  orgRoleKey: string | null;
  items: { contentId: string; contentType: ContentType; roleKey: string }[];
}

export interface RoleHoldersPageQuery {
  page: number;
  pageSize: number;
  sort: { field: RoleHolderSortField; direction: 'asc' | 'desc' };
  people?: string[] | undefined;
  roleNames: { key: string; name: string }[];
}

export interface TeamScope {
  memberRoleKey: string;
  invited: { orgUserId: string; roleKey: string; invitedAt: Date }[];
  roleKeys?: string[] | undefined;
  statuses?: OrgUserStatus[] | undefined;
}

export interface TeamQuery extends TeamScope {
  page: number;
  pageSize: number;
  sort: { field: TeamSortField; direction: 'asc' | 'desc' };
  people?: string[] | undefined;
  roleNames: { key: string; name: string }[];
}

export interface OrganizationsWriteScope {
  organizations: OrganizationsRepository;
  outbox: OutboxAppender;
}
export type OrganizationsUnitOfWork = UnitOfWork<OrganizationsWriteScope>;

export interface NewOrganizationRow {
  id: string;
  externalId?: string | null;
  name: string;
  slug: string;
  ownerId: string;
}

export interface NewInviteRow {
  email: string;
  roleKey: string;
  invitedBy: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface OrganizationsRepository {
  create(input: NewOrganizationRow): Promise<Organization>;
  update(id: string, input: UpdateOrganizationInput): Promise<Organization | null>;
  delete(id: string): Promise<Organization>;
  findById(id: string): Promise<Organization | null>;
  listIds(): Promise<string[]>;
  findByExternalId(externalId: string): Promise<Organization | null>;
  findBySlug(slug: string): Promise<Organization | null>;
  setMetadata(id: string, metadata: OrganizationMetadata): Promise<Organization>;
  findSettings(orgId: string, scopeId: string): Promise<Record<string, unknown> | null>;
  patchSettings(
    orgId: string,
    scopeId: string,
    patch: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  upsertPendingInvite(orgId: string, input: NewInviteRow): Promise<Invite>;
  setInviteStatus(orgId: string, id: string, status: string): Promise<Invite | null>;
  setInviteRole(
    orgId: string,
    id: string,
    roleKey: string,
    invitedBy: string,
  ): Promise<Invite | null>;
  findInviteByTokenHash(tokenHash: string): Promise<Invite | null>;
  findPendingInvite(orgId: string, email: string): Promise<Invite | null>;
  findInvitesByEmails(orgId: string, emails: string[]): Promise<Invite[]>;
  setInviteToken(
    orgId: string,
    id: string,
    tokenHash: string,
    expiresAt: Date,
    invitedBy: string,
  ): Promise<Invite | null>;
  findOrgUser(orgId: string, userId: string): Promise<OrgUser | null>;
  findOrgUsersByUser(userId: string): Promise<OrgUser[]>;
  createApp(app: App): Promise<App>;
  listApps(orgId: string): Promise<App[]>;
  listAppPage(orgId: string, query: AppsQuery): Promise<Page<App>>;
  findAppByDomain(domain: string): Promise<App | null>;
  updateApp(orgId: string, id: string, patch: UpdateAppInput): Promise<App | null>;
  deleteApp(orgId: string, id: string): Promise<App | null>;
  findOrgUserById(orgId: string, id: string): Promise<OrgUser | null>;
  findOrgUsersByIds(orgId: string, ids: string[]): Promise<OrgUser[]>;
  findOrgUsers(orgId: string, filter: OrgUsersQuery): Promise<OrgUser[]>;
  findTeam(orgId: string, query: TeamQuery): Promise<Page<TeamRow>>;
  findTeamOrgUsers(orgId: string, scope: TeamScope): Promise<OrgUser[]>;
  findPendingTeamInvites(orgId: string, memberRoleKey: string): Promise<Invite[]>;
  createOrgUser(input: CreateOrgUserInput): Promise<OrgUser>;
  updateOrgUser(orgId: string, id: string, patch: UpdateOrgUserInput): Promise<OrgUser | null>;
  deleteOrgUser(orgId: string, id: string): Promise<OrgUser | null>;
  actorFacts(orgId: string, orgUserId: string): Promise<ActorFacts | null>;
  callerFacts(authOrgId: string, userId: string | null): Promise<CallerFacts | null>;
  storedRoles(orgId: string): Promise<StoredOrgRole[]>;
  saveStoredRole(orgId: string, role: StoredOrgRole): Promise<void>;
  deleteStoredRole(orgId: string, key: string): Promise<boolean>;
  assignmentsOf(orgId: string, orgUserId: string): Promise<RoleAssignment[]>;
  assignmentPageOf(
    orgId: string,
    orgUserId: string,
    query: PersonRolesQuery & { defaultOrgRole: string },
  ): Promise<Page<AssignmentRow>>;
  assignmentsOfMany(orgId: string, orgUserIds: string[]): Promise<Map<string, AssignmentRow[]>>;
  holdersOn(
    orgId: string,
    contentId: string,
    query: RoleHoldersPageQuery,
  ): Promise<Page<RoleAssignment>>;
  holderOrgUsersOn(orgId: string, contentId: string): Promise<OrgUser[]>;
  holdersOf(orgId: string, roleKeys: string[], contentId?: string): Promise<string[]>;
  setOrgRole(
    orgId: string,
    orgUserId: string,
    roleKey: string | null,
    assignedBy: string,
  ): Promise<void>;
  setItemRole(
    orgId: string,
    orgUserId: string,
    contentId: string,
    contentType: ContentType,
    roleKey: string,
    assignedBy: string,
  ): Promise<void>;
  removeItemRole(
    orgId: string,
    orgUserId: string,
    contentId: string,
  ): Promise<RoleAssignment | null>;
  countHolders(orgId: string, roleKey: string, contentType?: ContentType | 'org'): Promise<number>;
  holderCounts(orgId: string, roleKeys: string[]): Promise<Record<string, number>>;
  ownerOrgUserId(orgId: string): Promise<string | null>;
  roleKeyUsage(): Promise<
    { orgId: string; roleKey: string; level: string; count: number; stored: boolean }[]
  >;
  lock(keys: string[]): Promise<void>;
}

export interface GrantReader {
  holdsAnyGrant(orgId: string, orgUserId: string): Promise<boolean>;
  communityMembersAmong(
    orgId: string,
    communityId: string,
    orgUserIds: string[],
  ): Promise<string[]>;
}

export type ContentItemReader = Pick<ContentServicePort, 'listContentTitles' | 'contentTypeOf'>;

export type AuthOrganization = Pick<Organization, 'id' | 'name' | 'slug' | 'createdAt'>;

export interface OrgAdmin {
  createOrganization(headers: AuthHeaders, input: NewOrganizationInput): Promise<AuthOrganization>;
  createOrganizationFor(
    ownerExternalId: string,
    input: NewOrganizationInput,
  ): Promise<AuthOrganization>;
  setActiveOrganization(headers: AuthHeaders, externalId: string): Promise<void>;
  deleteOrganization(headers: AuthHeaders, externalId: string): Promise<void>;
  updateOrganization(externalId: string, input: UpdateOrganizationInput): Promise<void>;
  grantMembership(orgExternalId: string, userExternalId: string): Promise<void>;
  setMembershipOwner(orgExternalId: string, userExternalId: string, owner: boolean): Promise<void>;
  removeMembership(orgExternalId: string, userExternalId: string): Promise<void>;
}

export interface Accounts {
  createAccount(input: PlatformAccount): Promise<{ externalId: string }>;
}

export interface StoredApiKey {
  id: string;
  name: string | null;
  start: string | null;
  roleKey: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
}

export interface NewApiKey {
  name: string;
  roleKey: string;
  expiresInDays?: number | undefined;
}

export interface ApiKeys {
  list(orgId: string, userExternalId: string, query: ApiKeysQuery): Promise<Page<StoredApiKey>>;
  create(
    orgId: string,
    userExternalId: string,
    input: NewApiKey,
  ): Promise<StoredApiKey & { key: string }>;
  countWithRole(orgId: string, roleKey: string): Promise<number>;
  revoke(orgId: string, userExternalId: string, keyId: string): Promise<void>;
  listConnectedApps(
    orgId: string,
    userExternalId: string,
    query: ConnectedAppsQuery,
  ): Promise<Page<ConnectedApp>>;
  revokeConnectedApp(orgId: string, userExternalId: string, clientId: string): Promise<void>;
  revokeAllFor(orgId: string, userExternalId: string): Promise<void>;
}
