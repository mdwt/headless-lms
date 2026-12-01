import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  AppListItem,
  NotificationCategoryListInUse,
  OrganizationDetail,
  Page,
  PeopleQuery,
  Permission,
  PersonDetail,
  PersonListItem,
  RoleDetail,
  RoleHolderListItem,
  RoleHoldersQuery,
  RolesQuery,
} from '../types/index.js';
import { apiKeyPermissions } from './api-key-permissions.js';

export interface RolesScope extends QueryScope {
  grantable: Permission[] | null;
}

export interface OrganizationsQueries {
  listPeople(query: PeopleQuery, scope: QueryScope): Promise<Page<PersonListItem>>;
  getPerson(orgUserId: string, scope: QueryScope): Promise<PersonDetail>;
  listRoleHolders(
    contentId: string,
    query: RoleHoldersQuery,
    scope: QueryScope,
  ): Promise<Page<RoleHolderListItem>>;
  listRoles(query: RolesQuery, scope: RolesScope): Promise<RoleDetail[]>;
  getRole(key: string, scope: QueryScope): Promise<RoleDetail>;
  getOrganization(scope: QueryScope): Promise<OrganizationDetail>;
  listApps(scope: QueryScope): Promise<AppListItem[]>;
  getOrgApp(appId: string, scope: QueryScope): Promise<AppListItem>;
  getOrgNotificationCategories(scope: QueryScope): Promise<NotificationCategoryListInUse>;
}

function scopeOf(actor: Actor): QueryScope {
  return { orgId: actor.orgId, viewerId: actor.id };
}

export const organizationsQueryAccess: QueryAccess<OrganizationsQueries> = {
  listPeople: (actor) => {
    actor.permissions.require('people:read');
    return scopeOf(actor);
  },
  getPerson: (actor) => {
    actor.permissions.require('people:read');
    return scopeOf(actor);
  },
  listRoleHolders: (actor) => {
    actor.permissions.require('people:read');
    return scopeOf(actor);
  },
  listRoles: (actor, query) => {
    if (!query.grantable) {
      actor.permissions.require('roles:read');
      return { ...scopeOf(actor), grantable: null };
    }
    return { ...scopeOf(actor), grantable: apiKeyPermissions(actor) };
  },
  getRole: (actor) => {
    actor.permissions.require('roles:read');
    return scopeOf(actor);
  },
  getOrganization: (actor) => scopeOf(actor),
  listApps: (actor) => {
    actor.permissions.require('organizations:read');
    return scopeOf(actor);
  },
  getOrgApp: (actor) => {
    actor.permissions.require('organizations:read');
    return scopeOf(actor);
  },
  getOrgNotificationCategories: (actor) => {
    actor.permissions.require('notification_categories:read');
    return scopeOf(actor);
  },
};
