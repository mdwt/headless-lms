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
  RolesQuery,
  SetRole,
  TransferOwnership,
  UpdateOrganization,
  UpdateRole,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor, resolveCaller } from '../scope.js';
import { requestApp } from '../request-domain.js';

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
        'For any signed-in person, including one with no organization yet. The caller becomes its owner, and the organization becomes the active one of the session. The session cookie keeps a cached copy of the session for up to five minutes, which still names the previous organization; read the session once with `GET /api/auth/get-session?disableCookieCache=true` to refresh the cookie before the next call. The organization starts with no app; create one with `POST /api/apps`. Returns the organization as `getOrganization` reads it. 400 when the slug is in use.',
      body: CreateOrganization.extend({
        name: CreateOrganization.shape.name.max(100),
      }),
      response: { 201: Organization, ...refusals(400) },
    },
    handler: async (req, reply) => {
      const org = await organizations.createOrganization(req.body, req.headers);
      return reply.code(201).send({
        name: org.name,
        slug: org.slug,
        id: org.id,
        createdAt: org.createdAt,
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
      description: `Requires \`organizations:write\`. Changes its name or slug and returns the organization as \`getOrganization\` does; 409 when the slug is taken. Changing the slug does not change its apps.`,
      body: UpdateOrganization,
      response: { 200: Organization, ...refusals(403, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await organizations.updateOrganization(req.body, actor);
      return queries.getOrganization(actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/current',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getOrganization',
      tags,
      summary: 'Read the active organization',
      description:
        'For any active member of the organization, an API key or an app token included; 403 for a caller who is not one. Returns the organization the request acts in: its id, name, slug and when it was created.',
      response: { 200: Organization, ...refusals(403) },
    },
    handler: async (req) => queries.getOrganization(await resolveActor(container, req)),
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
      description:
        "Requires `roles:read`; 403 without it. With `grantable=true`, requires `api_keys:write` instead and a signed-in person (403 for an API key or app token, the same refusal as `createApiKey`): the list then keeps the roles whose every permission the caller holds on the organization or on any content item, the roles the caller can put on an API key. Returns the roles of the organization, not paged: the deployment's roles in their order, then the roles the organization added, oldest first. Each role is resolved with the organization's changes to its name, description, levels, team flag and permissions, and carries `holders`, the number of people who hold it as their org role, on their pending invite or on a content item, each counted once.",
      querystring: RolesQuery,
      response: { 200: RoleList, ...refusals(400, 403) },
    },
    handler: async (req) => queries.listRoles(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/organizations/roles/:key',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getRole',
      tags: roleTags,
      summary: 'Read a role',
      description:
        "Requires `roles:read`; 403 without it. Returns one role as the role list does, resolved with the organization's changes and with its `holders` count. 404 when the organization has no role with that key.",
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
      description:
        'Requires `roles:write`; 403 without it. Renames the role or changes its description, levels, team flag or permissions, and emits `organization.role.updated`. A rename needs nothing else. Changing permissions, levels or the team flag needs every permission the role holds before and after the change (403 names the missing ones). Returns the role as `getRole` reads it afterwards. 400 when the body is invalid. 404 when the organization has no role with that key. 409 when Owner or Member is changed beyond its name, when the name is taken, when a permission does not fit the levels, or when a level the role is given on is removed.',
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
      description:
        'Requires `roles:write`; 403 without it, and 403 when the caller lacks a permission the new role holds. Adds a role to the organization, starting from the deployment role named in `base`, and emits `organization.role.created`. Returns the new role as `getRole` reads it, with its generated key and no holders. 400 when the body is invalid. 409 when `base` is not a deployment role or is Owner or Member, when the name is taken, or when a permission does not fit the levels.',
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
      description:
        "Requires `roles:write`; 403 without it, and 403 when the caller lacks a permission the role holds before or after. Deletes the organization's changes to a deployment role, so the deployment's version applies again, and emits `organization.role.updated`. Returns the role as `getRole` reads it afterwards. 404 when the organization has no role with that key. 409 for a role the organization added, when the deployment's name is taken by another role, or when a level the role is given on is removed.",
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
      description: `Requires \`roles:delete\`; 403 without it. Deletes a role the organization added and emits \`organization.role.deleted\`. 409 for a deployment role, which can be reset but not deleted, while the role is on an API key, and while anyone holds it as their org role, on a pending invite or on a content item (with the count). 404 when the organization has no role with this key.`,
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
      description:
        "Requires `people:read`; 403 without it. Returns a page of the people in the organization, active and invited, one row per person. Each row joins the person's name, email and profile photo, their org role by the name the organization uses, the roles they hold on content items with each item's title and type, the number of grants made to them, their average course progress and when they were last active. Of an invited person it shows only the name, the email and the role on the organization's own invite; their photo is null until they accept. The filters `search`, `email` (an exact match, ignoring case), `status`, `orgRole`, `team` and `withoutAccessTo` are combined, and all of them apply before paging. `sort` lists the sort keys; the default is `name`. 400 when a query parameter is invalid.",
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
      description:
        'Requires `people:read`; 403 without it. Returns one person of the organization in the shape of a row of the people list, whatever their roles: name, email, photo, status, org role, every role they hold on a content item, grant count, average progress and last activity. 404 when the organization has no person with that id.',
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
      description:
        "Requires `people:write`; 403 without it. Sets the person's org role and emits `organization.role.assigned` when it changed; `member` takes any other org role away. For an invited person it changes the role on their pending invite and emits nothing. Needs every permission the old and the new role hold (403 names the missing ones). Nobody changes their own roles (403). Returns the person as `getPerson` reads them afterwards. 400 when the body is invalid. 404 when the organization has no such person or role, or an invited person has no pending invite. 409 when the role is Owner, when the person is the owner, or when the role cannot be given on the organization.",
      params: OrgUserIdParam,
      body: SetRole,
      response: { 200: PersonDetail, ...refusals(400, 403, 404, 409) },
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
      description:
        "Requires `people:write`; 403 without it. Gives the person a role on one course, download, community or event, in place of any role they held there, and emits `organization.role.assigned` when it changed. Needs every permission the old and the new role give on that item (403 names the missing ones). Nobody changes their own roles (403). Returns the person as `getPerson` reads them afterwards. 400 when the body is invalid. 404 when the organization has no such person, content item or role. 409 when the role is Owner or Member, or does not list the item's type as a level.",
      params: OrgUserContentParam,
      body: SetRole,
      response: { 200: PersonDetail, ...refusals(400, 403, 404, 409) },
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
      description:
        'Requires `people:write`; 403 without it. Removes the role the person holds on one content item and emits `organization.role.unassigned`; their org role stays. Needs every permission the role gives on that item (403 names the missing ones). Nobody changes their own roles (403). Returns the person as `getPerson` reads them afterwards. 404 when the person holds no role on that item.',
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
        "Requires `people:read`; 403 without it. Returns a page of the people who hold a role on one course, download, community or event, oldest assignment first. Each row joins the holder's name, email and profile photo and the name the organization uses for the role, and on a community says whether the holder can open it. Of an invited holder it shows only the email on the organization's own invite. People who reach the item through their org role alone are not listed. 404 when the organization has no content item with that id. 400 when a query parameter is invalid.",
      params: ContentIdParam,
      querystring: RoleHoldersQuery,
      response: { 200: RoleHoldersPage, ...refusals(400, 403, 404) },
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
      description: `Requires \`people:delete\`. Needs every permission the person holds, where they hold it. Deletes their org user and their roles, cancels their pending invite (emitting \`organization.invite.canceled\`), emits \`organization.user.deleted\`, and revokes their API keys and connected apps here. Their grants, progress, reactions, flags, follows, chat places, notifications, notification settings and devices in the organization are deleted with them; the posts, comments and messages they wrote stay with a null author, and every record of them removing a post or comment, or starting or locking a chat, is set to null. The owner can't be removed (409). 403 also when the caller is the person, or lacks a permission the person holds. 404 when the organization has no such person.`,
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
      description: `Requires \`people:write\`; 403 without it. 400 when the body is not valid, such as an email that is not an address or an empty name. 404 when the role does not exist. The person is created by this call and returned as \`getPerson\` reads them, invited, with status 201, so access and item roles can be given before they accept. Needs every permission the role holds; never \`owner\` (409). \`domain\` is the domain the invite link opens and must be one of the organization's apps (409). An emailed invite for a role with no permissions needs a domain to open: the one named, or else the app that serves courses (409 when there is neither).`,
      body: CreateInvite,
      response: { 201: PersonDetail, ...refusals(400, 403, 404, 409) },
    },
    handler: async (req, reply) => {
      const caller = await resolveCaller(container, req);
      const invite = await organizations.createInvite(req.body, caller.actor, caller.userId);
      return reply.code(201).send(await queries.getPerson(invite.orgUserId, caller.actor));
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
      description: `Requires \`people:write\`. Issues a new link and a new expiry, the resender becomes the inviter, and \`organization.invite.updated\` is emitted. \`domain\` is the domain the invite link opens and must be one of the organization's apps (409). An invite for a role with no permissions needs a domain to open: the one named, or else the app that serves courses (409 when there is neither). 403 when the caller lacks a permission of the invite's role. 404 when the organization has no such person or the person has no pending invite.`,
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
      description: `Requires \`people:write\`; 403 without it, or when the caller lacks a permission of the invite's role. Cancels the pending invite and emits \`organization.invite.canceled\`. Someone still invited who holds no access and no item role is removed with it, emitting \`organization.user.deleted\`. 404 when the organization has no such person or the person has no pending invite.`,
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
        "For any signed-in person whose email matches the invitation. Makes the invite's organization the session's active one. The session cookie keeps a cached copy of the session for up to five minutes, which still names the previous organization; read the session once with `GET /api/auth/get-session?disableCookieCache=true` to refresh the cookie before the next call. 400 when the token is invalid or expired, the email does not match, or the inviter no longer holds the role.",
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
    handler: async (req) =>
      container.queries.organizations.getOrgNotificationCategories(
        await resolveActor(container, req),
      ),
  });

  r.route({
    method: 'PUT',
    url: '/api/notification-categories',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'replaceOrgNotificationCategories',
      tags: notificationTags,
      summary: "Replace the organization's notification categories",
      description: `Requires \`notification_categories:write\`. Stores the whole list and returns it as \`getOrgNotificationCategories\` does. 422 when a key repeats, a type cannot be in the org list, a reason is not allowed for its type, a channel is not configured, or earlier categories already cover everything a category covers.`,
      body: ReplaceNotificationCategories,
      response: { 200: NotificationCategoryList, ...refusals(400, 403, 422) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await container.notificationCategories.org.replace(actor.orgId, req.body.categories, actor);
      return container.queries.organizations.getOrgNotificationCategories(actor);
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
}
