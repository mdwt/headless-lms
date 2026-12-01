import type { Actor } from '../shared/actor.js';
import type { QueryAccess, QueryScope } from '../shared/queries.js';
import type {
  Page,
  PeopleQuery,
  PersonDetail,
  PersonListItem,
  RoleDetail,
  RoleHolderListItem,
  RoleHoldersQuery,
} from '../types/index.js';

export interface OrganizationsQueries {
  listPeople(query: PeopleQuery, scope: QueryScope): Promise<Page<PersonListItem>>;
  getPerson(orgUserId: string, scope: QueryScope): Promise<PersonDetail>;
  listRoleHolders(
    contentId: string,
    query: RoleHoldersQuery,
    scope: QueryScope,
  ): Promise<Page<RoleHolderListItem>>;
  listRoles(scope: QueryScope): Promise<RoleDetail[]>;
  getRole(key: string, scope: QueryScope): Promise<RoleDetail>;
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
  listRoles: (actor) => {
    actor.permissions.require('roles:read');
    return scopeOf(actor);
  },
  getRole: (actor) => {
    actor.permissions.require('roles:read');
    return scopeOf(actor);
  },
};
