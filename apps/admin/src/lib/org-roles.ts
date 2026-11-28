import type { OrgRole, RolesQuery } from "./api/types";

export const GIVABLE_ORG_ROLES: RolesQuery = {
  level: "org",
  givable: "true",
};

export function defaultOrgRole(roles: OrgRole[]): OrgRole | undefined {
  return roles.find((role) => role.system && role.permissions.length === 0);
}
