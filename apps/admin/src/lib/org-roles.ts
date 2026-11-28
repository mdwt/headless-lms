import type { OrgRole, RolesQuery } from "./api/types";

export const ROLE_CATALOGUE_SIZE = 100;

export const GIVABLE_ORG_ROLES: RolesQuery = {
  level: "org",
  givable: "true",
  pageSize: ROLE_CATALOGUE_SIZE,
};

export function defaultOrgRole(roles: OrgRole[]): OrgRole | undefined {
  return roles.find((role) => role.system && role.permissions.length === 0);
}
