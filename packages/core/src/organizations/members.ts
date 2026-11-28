import type {
  ContentType,
  Level,
  OrgUserProfile,
  OrgUserStatus,
  Permission,
  Person,
} from '../types/index.js';
import type { UserSort } from '../identity/index.js';
import type { SortKey } from '../types/schemas/shared.js';

export type MemberStatus = 'active' | 'invited';

export interface ItemRole {
  contentId: string;
  contentType: ContentType;
  title: string | null;
  roleKey: string;
  roleName: string;
}

export interface OrgUserIdsQuery {
  search?: string | undefined;
  sort?: UserSort | undefined;
  status?: OrgUserStatus | undefined;
  ids?: string[] | undefined;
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
