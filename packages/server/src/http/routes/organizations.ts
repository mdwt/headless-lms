import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AcceptInvite,
  AcceptInviteResult,
  ContentIdParam,
  CreateInvite,
  CreateOrganization,
  CreateRole,
  Invite,
  NotificationCategoryDefaults,
  NotificationCategoryList,
  NotificationChannelInfos,
  NotificationListScopeQuery,
  NotificationTypeInfos,
  ReplaceNotificationCategories,
  GetInviteResult,
  InviteTokenParam,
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
  SetRole,
  TransferOwnership,
  UpdateOrganization,
  UpdateRole,
  refusals,
} from '../schemas/index.js';
import type { CreatedInvite } from '@headless-lms/core/organizations';
import type { Container } from '../../app/container.js';
import { resolveActor, resolveCaller } from '../scope.js';
import { requestApp } from '../request-domain.js';

function inviteView(invite: CreatedInvite) {
  return {
    id: invite.id,
    orgUserId: invite.orgUserId,
    email: invite.email,
    roleKey: invite.roleKey,
    status: invite.status,
    expiresAt: invite.expiresAt,
    createdAt: invite.createdAt,
  };
}

export async function organizationsRoutes(
  app: FastifyInstance,
  container: Container,
): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const organizations = container.organizations;
  const queries = container.queries.organizations;
  const tags = ['Organizations'];
  const peopleTags = ['People'];
  const roleTags = ['Roles'];

  r.route({
    method: 'POST',
    url: '/api/organizations',
    preHandler: app.requireSession,
    schema: {
      operationId: 'createOrganization',
      tags,
      summary: 'Create an organization and make it active',
      description:
        'For any signed-in person, including one with no organization yet. The caller becomes its owner. The organization starts with no app; create one with `POST /api/apps`. 400 when the slug is in use.',
      body: CreateOrganization,
      response: { 201: Organization, ...refusals(400) },
    },
    handler: async (req, reply) => {
      const org = await organizations.createOrganization(req.body, req.headers);
      return reply.code(201).send({
        name: org.name,
        slug: org.slug,
        id: org.id,
        createdAt: org.createdAt.toISOString(),
      });
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/organizations',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateOrganization',
      tags,
      summary: 'Update the active organization',
      description: `Requires \`organizations:write\`. Changes its name or slug; 409 when the slug is taken. Changing the slug does not change its apps.`,
      body: UpdateOrganization,
      response: { 200: Organization, ...refusals(403, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      const org = await organizations.updateOrganization(req.body, actor);
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        createdAt: org.createdAt.toISOString(),
      };
    },
  });

  r.route({
    method: 'POST',
    url: '/api/organizations/transfer-ownership',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'transferOwnership',
      tags,
      summary: 'Transfer ownership of the organization',
      description:
        "Owner only. The new owner must be an active member. The previous owner takes the named org role, Member by default. 403 for anyone else, including the owner's API keys.",
      body: TransferOwnership,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await organizations.transferOwnership(req.body, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/roles',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listRoles',
      tags: roleTags,
      summary: "The organization's roles",
      description: `Requires \`roles:read\`. Each role with its levels, permissions and the number of people who hold it: as their org role, on their pending invite, or on a content item.`,
      response: { 200: RoleList, ...refusals(403) },
    },
    handler: async (req) => queries.listRoles(await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/roles/:key',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getRole',
      tags: roleTags,
      summary: 'Read a role',
      description: 'Requires `roles:read`.',
      params: RoleKeyParam,
      response: { 200: RoleDetail, ...refusals(403, 404) },
    },
    handler: async (req) => queries.getRole(req.params.key, await resolveActor(container, req)),
  });

  r.route({
    method: 'PATCH',
    url: '/api/organizations/roles/:key',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateRole',
      tags: roleTags,
      summary: 'Rename or change a role',
      description: `Requires \`roles:write\`. A rename needs nothing else. Changing permissions, levels or the team flag needs every permission the role holds before and after the change (403 names the missing ones). Owner and Member can only be renamed (409). Names are unique in the organization (409).`,
      params: RoleKeyParam,
      body: UpdateRole,
      response: { 200: RoleDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await organizations.updateRole(req.params.key, req.body, actor);
      return queries.getRole(req.params.key, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/organizations/roles',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createRole',
      tags: roleTags,
      summary: 'Add a role',
      description: `Requires \`roles:write\`. The role starts from a deployment role (\`base\`) and needs every permission it holds.`,
      body: CreateRole,
      response: { 201: RoleDetail, ...refusals(400, 403, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const key = await organizations.createRole(req.body, actor);
      return reply.code(201).send(await queries.getRole(key, actor));
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/organizations/roles/:key/customization',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'resetRole',
      tags: roleTags,
      summary: "Reset a role to the deployment's version",
      description: `Requires \`roles:write\`. Needs every permission the role holds before and after.`,
      params: RoleKeyParam,
      response: { 200: RoleDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await organizations.resetRole(req.params.key, actor);
      return queries.getRole(req.params.key, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/organizations/roles/:key',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteRole',
      tags: roleTags,
      summary: 'Delete a role the organization added',
      description: `Requires \`roles:delete\`. Refused while anyone holds it (409, with the count).`,
      params: RoleKeyParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      await organizations.deleteRole(req.params.key, await resolveActor(container, req));
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/people',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listPeople',
      tags: peopleTags,
      summary: "The organization's people",
      description: `Requires \`people:read\`. Everyone in the organization, invited people included, each with their org role, the roles they hold on content items, how many grants they hold, their average course progress and when they were last active. An invited person shows only the email and the role on the organization's invite; their name and photo are null until they accept. Search matches names and emails, and an invited person only by that email.`,
      querystring: PeopleQuery,
      response: { 200: PeoplePage, ...refusals(400, 403) },
    },
    handler: async (req) => queries.listPeople(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/people/:orgUserId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getPerson',
      tags: peopleTags,
      summary: 'A person in the organization',
      description: `Requires \`people:read\`. Opens for any person in the organization, whatever their roles, with their org role and every role they hold on a content item.`,
      params: OrgUserIdParam,
      response: { 200: PersonDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getPerson(req.params.orgUserId, await resolveActor(container, req)),
  });

  r.route({
    method: 'PUT',
    url: '/api/organizations/people/:orgUserId/roles/org',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'setOrgRole',
      tags: peopleTags,
      summary: "Set a person's org role",
      description: `Requires \`people:write\`. Needs every permission the old and the new role hold. Nobody changes their own roles, and the owner's role changes only by transfer.`,
      params: OrgUserIdParam,
      body: SetRole,
      response: { 200: PersonDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await organizations.setOrgRole(req.params.orgUserId, req.body.roleKey, actor);
      return queries.getPerson(req.params.orgUserId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/organizations/people/:orgUserId/roles/content/:contentId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'assignRole',
      tags: peopleTags,
      summary: 'Give a person a role on a content item',
      description: `Requires \`people:write\`. The role must list the item's type as a level. Needs every permission the old and the new role give there.`,
      params: OrgUserContentParam,
      body: SetRole,
      response: { 200: PersonDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await organizations.assignRole(
        req.params.orgUserId,
        req.params.contentId,
        req.body.roleKey,
        actor,
      );
      return queries.getPerson(req.params.orgUserId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/organizations/people/:orgUserId/roles/content/:contentId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'unassignRole',
      tags: peopleTags,
      summary: "Remove a person's role on a content item",
      description: 'Requires `people:write`.',
      params: OrgUserContentParam,
      response: { 200: PersonDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await organizations.unassignRole(req.params.orgUserId, req.params.contentId, actor);
      return queries.getPerson(req.params.orgUserId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/content/:contentId/roles',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listRoleHolders',
      tags: peopleTags,
      summary: 'The people with a role on a content item',
      description:
        "Requires `people:read`. Each holder comes with their name, email and photo, and on a community with whether they can open it. An invited holder shows only the email on the organization's invite. Oldest assignment first.",
      params: ContentIdParam,
      querystring: RoleHoldersQuery,
      response: { 200: RoleHoldersPage, ...refusals(403) },
    },
    handler: async (req) =>
      queries.listRoleHolders(req.params.contentId, req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'DELETE',
    url: '/api/organizations/people/:orgUserId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'removePerson',
      tags: peopleTags,
      summary: 'Remove a person from the organization',
      description: `Requires \`people:delete\`. Needs every permission the person holds, where they hold it. Revokes their API keys and connected apps here. The owner can't be removed (409); neither can someone whose posts must be kept (409).`,
      params: OrgUserIdParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      await organizations.removePerson(req.params.orgUserId, await resolveActor(container, req));
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/organizations/invites',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createInvite',
      tags: peopleTags,
      summary: 'Invite a person with an org role',
      description: `Requires \`people:write\`. The person is created by this call and returned as \`orgUserId\`, so access and item roles can be given before they accept. Needs every permission the role holds; never \`owner\` (409). \`domain\` is the domain the invite link opens and must be one of the organization's apps (409). An emailed invite for a role with no permissions needs a domain to open: the one named, or else the app that serves courses (409 when there is neither).`,
      body: CreateInvite,
      response: { 201: Invite, ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const caller = await resolveCaller(container, req);
      const invite = await organizations.createInvite(req.body, caller.actor, caller.userId);
      return reply.code(201).send(inviteView(invite));
    },
  });

  r.route({
    method: 'POST',
    url: '/api/organizations/people/:orgUserId/invite/resend',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'resendInvite',
      tags: peopleTags,
      summary: "Resend a person's pending invite",
      description: `Requires \`people:write\`. Issues a new link; the resender becomes the inviter. \`domain\` is the domain the invite link opens and must be one of the organization's apps (409). An invite for a role with no permissions needs a domain to open: the one named, or else the app that serves courses (409 when there is neither).`,
      params: OrgUserIdParam,
      querystring: ResendInvite,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const caller = await resolveCaller(container, req);
      await organizations.resendInvite(
        req.params.orgUserId,
        caller.actor,
        caller.userId,
        req.query.domain,
      );
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/organizations/people/:orgUserId/invite',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'cancelInvite',
      tags: peopleTags,
      summary: "Cancel a person's pending invite",
      description: `Requires \`people:write\`. Someone still invited who holds no access and no item role is removed with it.`,
      params: OrgUserIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      await organizations.cancelInvite(req.params.orgUserId, await resolveActor(container, req));
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/invites/:token',
    schema: {
      operationId: 'getInvite',
      tags: peopleTags,
      summary: 'Read an invite by its token',
      description:
        "Public: no session needed. The same 404 answers forged, expired and accepted tokens, and a token of another organization when the request comes from an app's domain, so a probe learns nothing.",
      params: InviteTokenParam,
      response: { 200: GetInviteResult, ...refusals(404) },
    },
    handler: async (req) =>
      organizations.describeInvite(req.params.token, await requestApp(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/organizations/invites/accept',
    preHandler: app.requireSession,
    schema: {
      operationId: 'acceptInvite',
      tags: peopleTags,
      summary: 'Accept an invite with the signed-in account',
      description:
        "For any signed-in person whose email matches the invitation. Makes the invite's organization the session's active one. 400 when the token is invalid or expired, the email does not match, or the inviter no longer holds the role.",
      body: AcceptInvite,
      response: { 200: AcceptInviteResult, ...refusals(400, 404) },
    },
    handler: async (req) => {
      await organizations.acceptInvite(
        { token: req.body.token, authUserId: req.authUser.id, email: req.authUser.email },
        req.headers,
      );
      return {};
    },
  });

  const notificationTags = ['Notifications'];

  r.route({
    method: 'GET',
    url: '/api/notification-types',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listNotificationTypes',
      tags: notificationTags,
      summary: 'List the notification types a category list can cover',
      description: `Requires one of \`notification_categories:read\`, \`communities:read\`. \`scope=org\` lists the types the org list can cover and needs \`notification_categories:read\`; \`scope=community\` lists those a community list can cover and also takes \`communities:read\` on any community. Each type carries all its scopes, so an editor can tell which types can be per space.`,
      querystring: NotificationListScopeQuery,
      response: { 200: NotificationTypeInfos, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.notificationCatalog.types(actor, req.query.scope);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/notification-channels',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listNotificationChannels',
      tags: notificationTags,
      summary: 'List the notification channels this deployment can deliver on',
      description: `Requires one of \`notification_categories:read\`, \`communities:read\`. \`communities:read\` on any community is enough. \`inApp\` is always first.`,
      response: { 200: NotificationChannelInfos, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.notificationCatalog.channels(actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/notification-categories',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getOrgNotificationCategories',
      tags: notificationTags,
      summary: "Get the organization's notification categories",
      description: `Requires \`notification_categories:read\`. The list in use for notifications outside any community, with \`source\` saying whether it is the default or a stored list.`,
      response: { 200: NotificationCategoryList, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.notificationCategories.org.get(actor.orgId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/notification-categories',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'replaceOrgNotificationCategories',
      tags: notificationTags,
      summary: "Replace the organization's notification categories",
      description: `Requires \`notification_categories:write\`. Stores the whole list. 422 when a key repeats, a type cannot be in the org list, a reason is not allowed for its type, a channel is not configured, or earlier categories already cover everything a category covers.`,
      body: ReplaceNotificationCategories,
      response: { 200: NotificationCategoryList, ...refusals(400, 403, 422) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.notificationCategories.org.replace(actor.orgId, req.body.categories, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/notification-categories',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'resetOrgNotificationCategories',
      tags: notificationTags,
      summary: 'Go back to the default notification categories for the organization',
      description: `Requires \`notification_categories:write\`. Removes the stored list; the default applies again.`,
      response: { 204: z.void(), ...refusals(403) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await container.notificationCategories.org.reset(actor.orgId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/notification-categories/defaults',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getDefaultNotificationCategories',
      tags: notificationTags,
      summary: 'Get the default notification categories',
      description: `Requires one of \`notification_categories:read\`, \`communities:read\`. The default org list (\`scope=org\`, which needs \`notification_categories:read\`) or community list (\`scope=community\`, which also takes \`communities:read\` on any community), offering only the configured channels.`,
      querystring: NotificationListScopeQuery,
      response: { 200: NotificationCategoryDefaults, ...refusals(403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return { categories: container.notificationCatalog.defaults(actor, req.query.scope) };
    },
  });
}
