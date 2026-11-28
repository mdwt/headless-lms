import type {
  ContentType,
  Level,
  OrgUserProfile,
  OrgUserStatus,
  Permission,
  Person,
} from '../types/index.js';
import type { SortKey } from '../types/schemas/shared.js';
import type { AssignmentRow, RoleKeys } from './effective-permissions.js';

export type MemberStatus = 'active' | 'invited';

export interface ItemRole {
  contentId: string;
  contentType: ContentType;
  title: string | null;
  roleKey: string;
  roleName: string;
}

export interface Member extends Pick<
  OrgUserProfile,
  'id' | 'firstName' | 'lastName' | 'email' | 'image'
> {
  orgRole: { key: string; name: string; team: boolean };
  isOwner: boolean;
  items: ItemRole[];
  status: MemberStatus;
  joinedAt: string | null;
  invitedAt: string | null;
}

export const TEAM_SORTS = ['name', 'email', 'role', 'status', 'joinedAt', 'invitedAt'] as const;
export type TeamSortField = (typeof TEAM_SORTS)[number];
export type TeamSort = SortKey<TeamSortField>;

export interface MembersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: TeamSort | undefined;
  roleKey?: string[] | undefined;
  status?: MemberStatus[] | undefined;
}

export interface TeamPageQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort: { field: TeamSortField; direction: 'asc' | 'desc' };
  roleKeys?: string[] | undefined;
  statuses?: MemberStatus[] | undefined;
  memberRoleKey: string;
  roleNames: { key: string; name: string }[];
}

export interface TeamRecord {
  profile: OrgUserProfile;
  joinedAt: Date;
  orgRoleKey: string | null;
  inviteRoleKey: string | null;
  invitedAt: Date | null;
  items: { contentId: string; contentType: ContentType; roleKey: string; title: string | null }[];
}

export interface HolderPageQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort: { field: RoleHolderSortField; direction: 'asc' | 'desc' };
  roleNames: { key: string; name: string }[];
  readers: RoleKeys;
}

export interface HolderRecord {
  profile: OrgUserProfile;
  roleKey: string;
  contentId: string;
  contentType: ContentType;
  hasCommunityAccess: boolean | null;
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
  lastActivityAt: string | null;
  /** The roles they hold on content items. */
  items: ItemRole[];
}

export const STUDENT_SORTS = [
  'name',
  'email',
  'joinedAt',
  'lastActivityAt',
  'avgProgress',
  'entitlementCount',
] as const;
export type StudentSort = SortKey<(typeof STUDENT_SORTS)[number]>;

export interface StudentsQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: StudentSort | undefined;
  withoutAccessTo?: string | undefined;
}

export interface StudentPageQuery extends StudentsQuery {
  students: boolean;
  memberRoleKey: string;
  id?: string | undefined;
}

export interface StudentRecord extends OrgUserProfile {
  joinedAt: string;
  entitlementCount: number;
  avgProgress: number;
  lastActivityAt: string | null;
  assignments: (AssignmentRow & { title: string | null })[];
}

export interface CommunityMember extends Pick<
  OrgUserProfile,
  'id' | 'firstName' | 'lastName' | 'email' | 'image'
> {
  team: boolean;
  roleName: string | null;
  opensEverySpace: boolean;
}

export const COMMUNITY_MEMBER_SORTS = ['name', 'email'] as const;
export type CommunityMemberSort = SortKey<(typeof COMMUNITY_MEMBER_SORTS)[number]>;

export interface CommunityMembersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: CommunityMemberSort | undefined;
  notInSpace?: string | undefined;
}

export interface CommunityMemberPageQuery extends CommunityMembersQuery {
  openers: { readers: RoleKeys; moderators: RoleKeys };
}

export interface CommunityMemberRecord {
  profile: OrgUserProfile;
  assignments: AssignmentRow[];
  opensEverySpace: boolean;
}

export interface DirectoryRow {
  orgUserId: string;
  displayName: string | null;
  headline: string | null;
  bio: string | null;
  imageAssetId: string | null;
}

export interface DirectoryQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: 'name' | '-name' | undefined;
}

export interface DirectoryEntry extends DirectoryRow {
  imageUrl: string | null;
  team: boolean;
  roleName: string | null;
  opensEverySpace: boolean;
}

export interface DirectoryPageQuery extends DirectoryQuery {
  readers: RoleKeys;
}

export interface DirectoryRecord {
  profile: OrgUserProfile;
  assignments: AssignmentRow[];
}

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface RoleView {
  key: string;
  name: string;
  description: string;
  base: string;
  levels: Level[];
  team: boolean;
  permissions: Permission[];
  system: boolean;
  added: boolean;
  customized: boolean;
  holders: number;
  givable: boolean;
}

export interface UpdateRoleInput {
  name?: string | undefined;
  description?: string | undefined;
  levels?: Level[] | undefined;
  team?: boolean | undefined;
  permissions?: Partial<Record<Permission, boolean>> | undefined;
}

export interface CreateRoleInput {
  base: string;
  name: string;
  description?: string | undefined;
  levels?: Level[] | undefined;
  team?: boolean | undefined;
  permissions?: Partial<Record<Permission, boolean>> | undefined;
}

export interface AssignmentView {
  orgUserId: string;
  roleKey: string;
  roleName: string;
  contentId: string | null;
  contentType: ContentType | null;
}

export interface RoleHolder extends Omit<AssignmentView, 'orgUserId'> {
  person: Person;
  hasCommunityAccess: boolean | null;
}

export const ROLE_HOLDER_SORTS = ['name', 'email', 'role'] as const;
export type RoleHolderSortField = (typeof ROLE_HOLDER_SORTS)[number];
export type RoleHolderSort = SortKey<RoleHolderSortField>;

export interface RoleHoldersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: RoleHolderSort | undefined;
}

export const ROLE_SORTS = ['name', 'holders'] as const;
export type RoleSortField = (typeof ROLE_SORTS)[number];
export type RoleSort = SortKey<RoleSortField>;

export interface RolesQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: RoleSort | undefined;
  level?: Level | undefined;
  team?: boolean | undefined;
  givable?: boolean | undefined;
}

export const API_KEY_ROLE_SORTS = ['name'] as const;
export type ApiKeyRoleSort = SortKey<(typeof API_KEY_ROLE_SORTS)[number]>;

export interface ApiKeyRolesQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: ApiKeyRoleSort | undefined;
}

export interface PersonRolesQuery {
  page: number;
  pageSize: number;
}

export const API_KEY_SORTS = ['name', 'createdAt', 'lastUsedAt', 'expiresAt'] as const;
export type ApiKeySortField = (typeof API_KEY_SORTS)[number];
export type ApiKeySort = SortKey<ApiKeySortField>;

export interface ApiKeysQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: ApiKeySort | undefined;
}

export const CONNECTED_APP_SORTS = ['name', 'connectedAt'] as const;
export type ConnectedAppSortField = (typeof CONNECTED_APP_SORTS)[number];
export type ConnectedAppSort = SortKey<ConnectedAppSortField>;

export interface ConnectedAppsQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: ConnectedAppSort | undefined;
}

export interface ViewerPermissions {
  orgRole: { key: string; name: string };
  isOwner: boolean;
  org: Permission[];
  content: Record<string, Permission[]>;
}

export interface InviteDetails {
  email: string;
  firstName: string | null;
  lastName: string | null;
}

export class OrganizationRuleError extends Error {}
export class InviteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InviteError';
  }
}
