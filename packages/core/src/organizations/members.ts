import type { Level, OrgUserStatus, Permission } from '../types/index.js';
import type { UserSort } from '../identity/index.js';

export interface OrgUserIdsQuery {
  search?: string | undefined;
  sort?: UserSort | undefined;
  status?: OrgUserStatus | undefined;
  ids?: string[] | undefined;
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
