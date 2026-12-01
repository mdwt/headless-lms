import { z } from 'zod';
import {
  ContentIdParam,
  CreateInvite,
  CreateRole,
  Invite,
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
    description: "Change the organization's name or slug.",
    kind: 'write',
    idempotent: true,
    openWorld: false,
    input: UpdateOrganization,
    output: Organization,
    call: async (input, { container, caller }) => {
      const org = await container.organizations.updateOrganization(input, caller.actor);
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        createdAt: org.createdAt,
      };
    },
  }),
  defineTool({
    name: 'list_roles',
    title: 'List roles',
    description:
      "Every role of the organization, the deployment's roles first and then the ones the organization added, each with its levels, team flag, permissions and how many people hold it. Needs roles:read. With grantable true, keeps the roles whose every permission you hold, the roles you can put on an API key; api_keys:write is then enough.",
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
      'Rename a role, or change its description, permissions, levels or team flag. Changes need every permission the role holds before and after. Returns the role as get_role reads it afterwards.',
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
      'Add a role to the organization, starting from a deployment role (base). Returns the new role with its generated key.',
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
      "Reset a deployment role to the deployment's version, dropping the organization's changes to it. Returns the role as get_role reads it afterwards.",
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
    description: 'Delete a role the organization added. Refused while anyone holds it.',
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
      "Search and page through everyone in the organization, active and invited. Each person comes with their name, email, status, org role, the roles they hold on content items with each item's title, the number of grants made to them, their average course progress and when they were last active; an invited person shows only the email and role on their invite. Filter by status, by orgRole (role keys, member included), by team (true: holds an org role other than Member or a role on an item; false: everyone else) or by withoutAccessTo (a content id no active grant opens to them). Sort by name, firstName, lastName, email, role, status, joinedAt, invitedAt, entitlementCount, avgProgress or lastActiveAt, with - in front for descending. Needs people:read.",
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
      'Page through the people who hold a role on one course, download, community or event, oldest assignment first. Each holder comes with their name, email and the name of the role, and on a community with whether they can open it. Needs people:read.',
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
      "Set a person's org role; for an invited person, the role on their pending invite. Needs every permission the old and the new role hold. Returns the person as get_person reads them afterwards.",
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
      "Give a person a role on one course, download, community or event, in place of any role they held there. The role must list the item's type. Returns the person as get_person reads them afterwards.",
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
      "Remove a person's role on one course, download, community or event. Their org role stays. Returns the person as get_person reads them afterwards.",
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
    name: 'invite_person',
    title: 'Invite person',
    description:
      'Invite someone by email with an org role (default member). They exist as an invited person at once.',
    kind: 'write',
    idempotent: false,
    openWorld: true,
    input: CreateInvite,
    output: Invite,
    call: async (input, { container, caller }) => {
      const invite = await container.organizations.createInvite(input, caller.actor, caller.userId);
      return {
        id: invite.id,
        orgUserId: invite.orgUserId,
        email: invite.email,
        roleKey: invite.roleKey,
        status: invite.status,
        expiresAt: invite.expiresAt,
        createdAt: invite.createdAt,
      };
    },
  }),
  defineTool({
    name: 'resend_invite',
    title: 'Resend invite',
    description: "Send a person's pending invite email again, with a new link.",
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
    description: "Cancel a person's pending invite.",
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
      'Remove a person from the organization, with their API keys and connected apps here. Needs every permission they hold.',
    kind: 'destructive',
    idempotent: false,
    openWorld: false,
    input: OrgUserIdParam,
    call: ({ orgUserId }, { container, caller }) =>
      container.organizations.removePerson(orgUserId, caller.actor),
  }),
];
