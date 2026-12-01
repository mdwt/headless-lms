export type {
  Organization,
  OrganizationInput,
  OrganizationMetadata,
  OrgUser,
  OrgUserInput,
  Invite,
  InviteInput,
  OrgUserProfile,
  OrgUserStatus,
  NewOrganizationInput,
  AddOrgUserInput,
  CreateOrgUserInput,
  UpdateOrgUserInput,
  CreateInviteInput,
  AcceptInviteInput,
  Level,
  Permission,
  RoleKey,
  OrgRoleRow,
  RoleAssignment,
  ItemRole,
  PersonListItem,
  PersonDetail,
  PeopleSort,
  PeopleQuery,
  RoleHolderListItem,
  RoleHoldersQuery,
  RoleDetail,
  RolesQuery,
  OrganizationDetail,
  ViewerPermissions,
} from './schemas/organizations.js';

export type ContentId = string;

export type OrganizationId = string;
export type OrgUserId = string;
export type InviteId = string;

export interface CreateOrganizationInput {
  externalId?: string;
  name?: string;
  slug?: string;
  logo?: string;
  ownerId: string;
}
