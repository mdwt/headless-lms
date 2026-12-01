import type { Permission, RoleDetail } from '../types/index.js';
import { DEFAULT_ROLES, OWNER_ROLE_KEY, type RoleDefinition } from './default-roles.js';
import { resolvePermissions, type AssignmentRow } from './effective-permissions.js';
import { catalogOf, resolveOrgRoles, resolveRole, type StoredOrgRole } from './org-roles.js';

export interface OrgRoleSet {
  readonly defaults: readonly Pick<RoleDefinition, 'key' | 'name'>[];
  detail(key: string, stored: StoredOrgRole | undefined, holders: number): RoleDetail | null;
  holds(
    permission: Permission,
    on: string,
    assignments: readonly AssignmentRow[],
    stored: readonly StoredOrgRole[],
  ): boolean;
}

export function orgRoleSet(defaults: readonly RoleDefinition[] = DEFAULT_ROLES): OrgRoleSet {
  const catalog = catalogOf(defaults);
  return {
    defaults: defaults.map(({ key, name }) => ({ key, name })),
    detail(key, stored, holders) {
      const role = resolveRole(key, catalog, stored);
      return role && { ...role, holders, givable: role.key !== OWNER_ROLE_KEY };
    },
    holds(permission, on, assignments, stored) {
      const roles = new Map(resolveOrgRoles(catalog, stored).map((role) => [role.key, role]));
      return resolvePermissions({ assignments, roles }).has(permission, on);
    },
  };
}
