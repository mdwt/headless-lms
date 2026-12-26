import type { Invite, Organization, OrganizationMetadata, OrgUser } from './model.js';
import type {
  CreateRoleInput,
  InviteDetails,
  UpdateRoleInput,
  ViewerPermissions,
} from './members.js';
import type { OutboxAppender, UnitOfWork } from '../shared/ports.js';
import type { Actor, EffectivePermissions } from '../shared/actor.js';
import type {
  ApiKeySummary,
  App,
  UpdateAppInput,
  ConnectedApp,
  ContentType,
  CreatedApiKey,
  OrgUserStatus,
  Permission,
  RoleAssignment,
} from '../types/index.js';
import type { AssignmentRow } from './effective-permissions.js';
import type { OrgRole, StoredOrgRole } from './org-roles.js';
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

export type CallerLimit = { scopes: readonly Permission[] } | { roleKey: string };

export interface PlatformAccountInOrganization {
  firstName: string;
  lastName: string | null;
  email: string;
}

export interface PlatformAccountInOrganizationInput {
  firstName: string;
  lastName?: string | null | undefined;
  email: string;
}

export interface PlatformOrganizationInput {
  name: string;
  slug?: string | undefined;
  metadata?: OrganizationMetadata | undefined;
  platformAccount: PlatformAccountInOrganizationInput;
}

export interface UpdatePlatformOrganizationInput {
  platformAccount: PlatformAccountInOrganizationInput;
}

export type PlatformOrganizationDetails = AuthOrganization & {
  metadata: OrganizationMetadata;
  platformAccount: PlatformAccountInOrganization | null;
};

export interface PersonInOrganization {
  email: string;
  firstName: string | null;
  lastName: string | null;
}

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
  getOrgUser(orgId: string, userId: string): Promise<OrgUser | null>;
  getOrgUserById(orgId: string, id: string): Promise<OrgUser | null>;
  getOrgUsersByIds(orgId: string, ids: string[]): Promise<OrgUser[]>;
  /** The names active org users show under, by the People rule. Invited people and people with no name are left out. */
  displayNames(orgId: string, orgUserIds: string[]): Promise<Record<string, string>>;
  getOrgUsersByUserIds(orgId: string, userIds: string[]): Promise<OrgUser[]>;
  orgIds(): Promise<string[]>;

  appOfPerson(email: string, domains: readonly string[]): Promise<App | null>;
  sessionOrganization(
    person: { id: string; email: string },
    domains: readonly string[],
  ): Promise<SessionOrganization>;
  hasOpenInvite(email: string): Promise<boolean>;
  acceptsSession(at: AppAt, authOrgId: string): boolean;
  acceptsSwitch(at: AppAt, to: { id?: string | null; slug?: string }): boolean;
  linkDomain(email: string, returnTo: string | null, named: readonly string[]): Promise<LinkDomain>;

  actorFor(orgId: string, orgUserId: string, limit?: CallerLimit): Promise<Actor | null>;
  resolveCaller(
    authOrgId: string,
    authUserId: string,
    limit?: CallerLimit,
  ): Promise<ResolvedCaller | null>;
  resolveSessionCaller(
    authOrgId: string,
    authUserId: string,
    domain: string | null,
  ): Promise<SessionCaller>;
  systemActor(orgId: string): Actor;
  permissionsOfMany(
    orgId: string,
    orgUserIds: string[],
  ): Promise<Map<string, EffectivePermissions>>;
  holders(orgId: string, permission: Permission, on?: string): Promise<string[]>;
  findRole(orgId: string, key: string): Promise<OrgRole | null>;
  permissionList(): PermissionListEntry[];
  viewerPermissions(actor: Actor): ViewerPermissions;
  auditRoleKeys(): Promise<number>;

  updateRole(key: string, input: UpdateRoleInput, actor: Actor): Promise<void>;
  createRole(input: CreateRoleInput, actor: Actor): Promise<string>;
  resetRole(key: string, actor: Actor): Promise<void>;
  deleteRole(key: string, actor: Actor): Promise<void>;

  setOrgRole(orgUserId: string, roleKey: string, actor: Actor): Promise<void>;
  assignRole(orgUserId: string, contentId: string, roleKey: string, actor: Actor): Promise<void>;
  unassignRole(orgUserId: string, contentId: string, actor: Actor): Promise<void>;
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

  listApiKeys(actor: Actor): Promise<ApiKeySummary[]>;
  createApiKey(input: CreateApiKeyInput, actor: Actor): Promise<CreatedApiKey>;
  deleteApiKey(keyId: string, actor: Actor): Promise<void>;
  listConnectedApps(actor: Actor): Promise<ConnectedApp[]>;
  revokeConnectedApp(clientId: string, actor: Actor): Promise<void>;

  createPlatformOrganization(input: PlatformOrganizationInput): Promise<PlatformOrganization>;
  createPlatformApiKey(orgId: string, name: string): Promise<CreatedApiKey>;
  getPlatformOrganization(slug: string): Promise<PlatformOrganizationDetails>;
  updatePlatformOrganization(
    orgId: string,
    input: UpdatePlatformOrganizationInput,
  ): Promise<PlatformOrganizationDetails>;
  isPlatformAccount(email: string): boolean;
  personIn(orgId: string, userId: string): Promise<PersonInOrganization | null>;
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

export interface CallerLookup {
  caller: CallerFacts | null;
  at: AppAt | null;
}

export interface ResolvedCaller {
  orgId: string;
  userId: string | null;
  orgUserId: string | null;
  actor: Actor | null;
}

export interface SessionCaller {
  caller: ResolvedCaller | null;
  at: AppAt | null;
}

export interface OrgUsersQuery {
  status?: OrgUserStatus | undefined;
  ids?: string[] | undefined;
  userIds?: string[] | undefined;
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
  createdBy: string;
}

export interface Invitee {
  email: string;
  userId: string;
}

export interface NewInviteRow {
  email: string;
  firstName: string | null;
  lastName: string | null;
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
  findAppByDomain(domain: string): Promise<App | null>;
  updateApp(orgId: string, id: string, patch: UpdateAppInput): Promise<App | null>;
  deleteApp(orgId: string, id: string): Promise<App | null>;
  findOrgUserById(orgId: string, id: string): Promise<OrgUser | null>;
  findOrgUsersByIds(orgId: string, ids: string[]): Promise<OrgUser[]>;
  findOrgUsers(orgId: string, filter: OrgUsersQuery): Promise<OrgUser[]>;
  createOrgUser(input: CreateOrgUserInput): Promise<OrgUser>;
  updateOrgUser(orgId: string, id: string, patch: UpdateOrgUserInput): Promise<OrgUser | null>;
  deleteOrgUser(orgId: string, id: string): Promise<OrgUser | null>;
  actorFacts(orgId: string, orgUserId: string): Promise<ActorFacts | null>;
  callerFacts(authOrgId: string, authUserId: string, domain: string | null): Promise<CallerLookup>;
  storedRoles(orgId: string): Promise<StoredOrgRole[]>;
  saveStoredRole(orgId: string, role: StoredOrgRole): Promise<void>;
  deleteStoredRole(orgId: string, key: string): Promise<boolean>;
  assignmentsOf(orgId: string, orgUserId: string): Promise<RoleAssignment[]>;
  assignmentsOfMany(orgId: string, orgUserIds: string[]): Promise<Map<string, AssignmentRow[]>>;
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
  pendingInviteEmails(orgId: string, roleKey: string): Promise<string[]>;
  countHolders(
    orgId: string,
    roleKey: string,
    level: ContentType | 'org' | undefined,
    invitees: readonly Invitee[],
  ): Promise<number>;
  ownerOrgUserId(orgId: string): Promise<string | null>;
  roleKeyUsage(): Promise<
    { orgId: string; roleKey: string; level: string; count: number; stored: boolean }[]
  >;
  lock(keys: string[]): Promise<void>;
}

export interface GrantReader {
  holdsAnyGrant(orgId: string, orgUserId: string): Promise<boolean>;
}

export type ContentItemReader = Pick<ContentServicePort, 'contentTypeOf'>;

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
  list(orgId: string, userExternalId: string): Promise<StoredApiKey[]>;
  create(
    orgId: string,
    userExternalId: string,
    input: NewApiKey,
  ): Promise<StoredApiKey & { key: string }>;
  countWithRole(orgId: string, roleKey: string): Promise<number>;
  revoke(orgId: string, userExternalId: string, keyId: string): Promise<void>;
  listConnectedApps(orgId: string, userExternalId: string): Promise<ConnectedApp[]>;
  revokeConnectedApp(orgId: string, userExternalId: string, clientId: string): Promise<void>;
  revokeAllFor(orgId: string, userExternalId: string): Promise<void>;
}
