import { z } from 'zod';
import {
  ContentIdParam,
  CreateInvite,
  CreateRole,
  OrgUserContentParam,
  OrgUserIdParam,
  Organization,
  PeoplePage,
  PeopleQuery,
  PersonDetail,
  ResendInvite,
  RoleDetail,
  RoleHoldersPage,
  RoleHoldersQuery,
  RoleKeyParam,
  RoleList,
  RolesQuery,
  SetRole,
  UpdateOrganization,
  UpdateRole,
} from '../../schemas/index.js';
import { defineTool, type Tool } from '../tool.js';

export const organizationTools: Tool[] = [
  defineTool({
    name: 'update_organization',
    title: 'Update organization',
    description:
      "Set the organization's name and slug; send both, the current value for the one that stays. Needs organizations:write. A slug another organization has is refused. Returns the organization afterwards: its id, name, slug and when it was created.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateOrganization,
    output: Organization,
    call: async (input, { container, caller }) => {
      await container.organizations.updateOrganization(input, caller.actor);
      return container.queries.organizations.getOrganization(caller.actor);
    },
  }),
  defineTool({
    name: 'list_roles',
    title: 'List roles',
    description:
      "Every role of the organization, the deployment's roles first and then the ones the organization added, each with its levels, team flag, permissions and how many people hold it. Needs roles:read. With grantable true, keeps the roles whose every permission you hold, the roles you can put on an API key; that needs api_keys:write and is refused to API keys and app tokens.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: RolesQuery,
    output: z.object({ roles: RoleList }),
    call: async (input, { container, caller }) => ({
      roles: await container.queries.organizations.listRoles(input, caller.actor),
    }),
  }),
  defineTool({
    name: 'get_role',
    title: 'Get role',
    description:
      'One role by its key, with its levels, team flag, permissions and how many people hold it. Needs roles:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: RoleKeyParam,
    output: RoleDetail,
    call: ({ key }, { container, caller }) =>
      container.queries.organizations.getRole(key, caller.actor),
  }),
  defineTool({
    name: 'update_role',
    title: 'Update role',
    description:
      'Rename a role, or change its description, permissions, levels or team flag. Needs roles:write; changing permissions, levels or the team flag also needs every permission the role holds before and after. Returns the role as get_role reads it afterwards.',
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateRole.extend(RoleKeyParam.shape),
    output: RoleDetail,
    call: async ({ key, ...input }, { container, caller }) => {
      await container.organizations.updateRole(key, input, caller.actor);
      return container.queries.organizations.getRole(key, caller.actor);
    },
  }),
  defineTool({
    name: 'create_role',
    title: 'Create role',
    description:
      'Add a role to the organization, starting from a deployment role (base). Needs roles:write and every permission the new role holds. Returns the new role with its generated key.',
    kind: 'write',
    idempotent: false,
    openWorld: false,
    input: CreateRole,
    output: RoleDetail,
    call: async (input, { container, caller }) => {
      const key = await container.organizations.createRole(input, caller.actor);
      return container.queries.organizations.getRole(key, caller.actor);
    },
  }),
  defineTool({
    name: 'reset_role',
    title: 'Reset role',
    description:
      "Reset a deployment role to the deployment's version, dropping the organization's changes to it. Needs roles:write and every permission the role holds before and after. Returns the role as get_role reads it afterwards.",
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: RoleKeyParam,
    output: RoleDetail,
    call: async ({ key }, { container, caller }) => {
      await container.organizations.resetRole(key, caller.actor);
      return container.queries.organizations.getRole(key, caller.actor);
    },
  }),
  defineTool({
    name: 'delete_role',
    title: 'Delete role',
    description: 'Delete a role the organization added. Needs roles:delete. Refused while anyone holds it or an API key carries it.',
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: RoleKeyParam,
    call: ({ key }, { container, caller }) => container.organizations.deleteRole(key, caller.actor),
  }),
  defineTool({
    name: 'list_people',
    title: 'List people',
    description:
      "Search and page through everyone in the organization, active and invited. Each person comes with their name, email, status, org role, the roles they hold on content items with each item's title, the number of grants made to them, their average course progress and when they were last active; an invited person shows only the name, email and role on their invite. Filter by email (an exact address, ignoring case), by status, by orgRole (role keys, member included), by team (true: their org role or a role they hold on an item has the team flag set; false: everyone else) or by withoutAccessTo (a content id no active grant opens to them). Sort by name, lastName, email, role, status, joinedAt, invitedAt, entitlementCount, avgProgress or lastActiveAt, with - in front for descending. Needs people:read.",
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: PeopleQuery,
    output: PeoplePage,
    call: (input, { container, caller }) =>
      container.queries.organizations.listPeople(input, caller.actor),
  }),
  defineTool({
    name: 'get_person',
    title: 'Get person',
    description:
      'One person of the organization by their org user id, in the shape of a list_people row: name, email, status, org role, every role they hold on a content item, grant count, average progress and last activity. Needs people:read.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: OrgUserIdParam,
    output: PersonDetail,
    call: ({ orgUserId }, { container, caller }) =>
      container.queries.organizations.getPerson(orgUserId, caller.actor),
  }),
  defineTool({
    name: 'list_role_holders',
    title: 'List role holders',
    description:
      'Page through the people who hold a role on one course, download, community or event, oldest assignment first. Each holder comes with their name, email and the name of the role, and on a community with whether they can open it. Needs people:read. Fails when the organization has no such content item.',
    kind: 'read',
    idempotent: true,
    openWorld: false,
    input: RoleHoldersQuery.extend(ContentIdParam.shape),
    output: RoleHoldersPage,
    call: ({ contentId, ...query }, { container, caller }) =>
      container.queries.organizations.listRoleHolders(contentId, query, caller.actor),
  }),
  defineTool({
    name: 'set_org_role',
    title: 'Set org role',
    description:
      "Set a person's org role; for an invited person, the role on their pending invite. Needs people:write and every permission the old and the new role hold. Nobody changes their own roles. Returns the person as get_person reads them afterwards.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: SetRole.extend(OrgUserIdParam.shape),
    output: PersonDetail,
    call: async ({ orgUserId, roleKey }, { container, caller }) => {
      await container.organizations.setOrgRole(orgUserId, roleKey, caller.actor);
      return container.queries.organizations.getPerson(orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'assign_role',
    title: 'Give a role on content',
    description:
      "Give a person a role on one course, download, community or event, in place of any role they held there. Needs people:write and every permission the old and the new role give on that item. The role must list the item's type. Returns the person as get_person reads them afterwards.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: SetRole.extend(OrgUserContentParam.shape),
    output: PersonDetail,
    call: async ({ orgUserId, contentId, roleKey }, { container, caller }) => {
      await container.organizations.assignRole(orgUserId, contentId, roleKey, caller.actor);
      return container.queries.organizations.getPerson(orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'unassign_role',
    title: 'Remove a role on content',
    description:
      "Remove a person's role on one course, download, community or event. Needs people:write and every permission the role gives on that item. Their org role stays. Returns the person as get_person reads them afterwards.",
    kind: 'destructive',
    idempotent: true,
    openWorld: false,
    input: OrgUserContentParam,
    output: PersonDetail,
    call: async ({ orgUserId, contentId }, { container, caller }) => {
      await container.organizations.unassignRole(orgUserId, contentId, caller.actor);
      return container.queries.organizations.getPerson(orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'create_invite',
    title: 'Invite person',
    description:
      'Invite someone by email with an org role (default member). Needs people:write and every permission the role holds. They exist as an invited person at once, and are returned as get_person reads them.',
    kind: 'write',
    idempotent: false,
    openWorld: true,
    input: CreateInvite,
    output: PersonDetail,
    call: async (input, { container, caller }) => {
      const invite = await container.organizations.createInvite(input, caller.actor, caller.userId);
      return container.queries.organizations.getPerson(invite.orgUserId, caller.actor);
    },
  }),
  defineTool({
    name: 'resend_invite',
    title: 'Resend invite',
    description: "Send a person's pending invite email again, with a new link and a new expiry. Needs people:write and every permission the invite's role holds.",
    kind: 'write',
    idempotent: false,
    openWorld: true,
    input: OrgUserIdParam.extend(ResendInvite.shape),
    call: ({ orgUserId, domain }, { container, caller }) =>
      container.organizations.resendInvite(orgUserId, caller.actor, caller.userId, domain),
  }),
  defineTool({
    name: 'cancel_invite',
    title: 'Cancel invite',
    description: "Cancel a person's pending invite. Someone still invited who holds no access and no item role is removed with it. Needs people:write and every permission the invite's role holds.",
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: OrgUserIdParam,
    call: ({ orgUserId }, { container, caller }) =>
      container.organizations.cancelInvite(orgUserId, caller.actor),
  }),
  defineTool({
    name: 'remove_person',
    title: 'Remove person',
    description:
      'Remove a person from the organization, with their API keys and connected apps here. Needs people:delete and every permission they hold. The owner and the caller cannot be removed.',
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: OrgUserIdParam,
    call: ({ orgUserId }, { container, caller }) =>
      container.organizations.removePerson(orgUserId, caller.actor),
  }),
];
