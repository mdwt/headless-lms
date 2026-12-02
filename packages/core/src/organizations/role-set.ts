import type { RoleDetail } from '../types/index.js';
import { DEFAULT_ROLES, OWNER_ROLE_KEY, type RoleDefinition } from './default-roles.js';
import { catalogOf, resolveRole, type StoredOrgRole } from './org-roles.js';

export interface OrgRoleSet {
  readonly defaults: readonly RoleDefinition[];
  detail(key: string, stored: StoredOrgRole | undefined, holders: number): RoleDetail | null;
}

export function orgRoleSet(defaults: readonly RoleDefinition[] = DEFAULT_ROLES): OrgRoleSet {
  const catalog = catalogOf(defaults);
  return {
    defaults,
    detail(key, stored, holders) {
      const role = resolveRole(key, catalog, stored);
      return role && { ...role, holders, givable: role.key !== OWNER_ROLE_KEY };
    },
  };
}
