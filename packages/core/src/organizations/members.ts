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
  orgRole: { key: string; name: string };
  isOwner: boolean;
  items: ItemRole[];
  status: MemberStatus;
  joinedAt: string | null;
  invitedAt: string | null;
}

export const TEAM_SORTS = ['name', 'email', 'role', 'status', 'joinedAt'] as const;
export type TeamSortField = (typeof TEAM_SORTS)[number];
export type TeamSort = SortKey<TeamSortField>;

export interface MembersQuery {
  page: number;
  pageSize: number;
  search?: string | undefined;
  sort?: TeamSort | undefined;
  roleKey?: string | undefined;
  status?: MemberStatus | undefined;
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
