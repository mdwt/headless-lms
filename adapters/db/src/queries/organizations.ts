import type { FileUrls } from "@headless-lms/core/assets";
import type {
  OrganizationsQueries,
  OrgRoleSet,
  RolesScope,
} from "@headless-lms/core/organizations";
import type { NotificationCategoryLists } from "@headless-lms/core/shared/notification-categories";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  AppDetail,
  AppListItem,
  NotificationCategoryListInUse,
  OrganizationDetail,
  Page,
  PeopleQuery,
  PersonDetail,
  PersonListItem,
  RoleDetail,
  RoleHolderListItem,
  RoleHoldersQuery,
  RolesQuery,
} from "@headless-lms/core/types";
import type { QueryDb } from "./db.js";
import { getOrgApp, listApps } from "./organizations/apps.js";
import { getOrgNotificationCategories } from "./organizations/notification-categories.js";
import { getOrganization } from "./organizations/organization.js";
import { getPerson, listPeople } from "./organizations/people.js";
import { listRoleHolders } from "./organizations/role-holders.js";
import { getRole, listRoles } from "./organizations/roles.js";
import { translateDbErrors } from "../repositories/pg-errors.js";
export interface OrganizationsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
  categoryLists: NotificationCategoryLists;
}

export class DrizzleOrganizationsQueries implements OrganizationsQueries {
  constructor(
    private readonly db: QueryDb,
    private readonly ports: OrganizationsQueryPorts,
  ) {}

  listPeople(query: PeopleQuery, scope: QueryScope): Promise<Page<PersonListItem>> {
    return listPeople(this.db, this.ports, query, scope);
  }

  getPerson(orgUserId: string, scope: QueryScope): Promise<PersonDetail> {
    return getPerson(this.db, this.ports, orgUserId, scope);
  }

  listRoleHolders(
    contentId: string,
    query: RoleHoldersQuery,
    scope: QueryScope,
  ): Promise<Page<RoleHolderListItem>> {
    return listRoleHolders(this.db, this.ports, contentId, query, scope);
  }

  listRoles(_query: RolesQuery, scope: RolesScope): Promise<RoleDetail[]> {
    return listRoles(this.db, this.ports, scope);
  }

  getRole(key: string, scope: QueryScope): Promise<RoleDetail> {
    return getRole(this.db, this.ports, key, scope);
  }

  getOrganization(scope: QueryScope): Promise<OrganizationDetail> {
    return getOrganization(this.db, scope);
  }

  listApps(scope: QueryScope): Promise<AppListItem[]> {
    return listApps(this.db, scope);
  }

  getOrgApp(appId: string, scope: QueryScope): Promise<AppDetail> {
    return getOrgApp(this.db, appId, scope);
  }

  getOrgNotificationCategories(scope: QueryScope): Promise<NotificationCategoryListInUse> {
    return getOrgNotificationCategories(this.db, this.ports.categoryLists, scope);
  }
}

translateDbErrors(DrizzleOrganizationsQueries);
