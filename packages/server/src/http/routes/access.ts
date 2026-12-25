import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import {
  ApiKeyIdParam,
  ApiKeyList,
  ClientIdParam,
  ConnectedAppList,
  CreateApiKey,
  CreatedApiKey,
  PermissionDefinitionList,
  ViewerPermissions,
  refusals,
} from '../schemas/index.js';
import { resolveActor } from '../scope.js';

export async function accessRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['Access'];
  const organizations = container.organizations;

  r.route({
    method: 'GET',
    url: '/api/access/permissions/list',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listPermissions',
      tags,
      summary: 'Every permission, with its label, description and level',
      description: `For any active member of the organization; no permission is needed. 403 for a caller who is not one. For role screens, the key-creation screen and the consent screen.`,
      response: { 200: PermissionDefinitionList, ...refusals(403) },
    },
    handler: async (req) => {
      await resolveActor(container, req);
      return organizations.permissionList();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/access/permissions',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getMyPermissions',
      tags,
      summary: 'Your effective permissions in this organization',
      description: `For any active member of the organization, an API key or an app token included; 403 for a caller who is not one. Returns who the caller is in the organization and what they may do: their org user id, their org role, whether they own the organization, the permissions they hold on the organization, and the ones a role on a content item gives them on that item. For an API key or an app token, the permissions are those of the key or the token, limited to what its creator holds.`,
      response: { 200: ViewerPermissions, ...refusals(403) },
    },
    handler: async (req) => organizations.viewerPermissions(await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/access/connected-apps',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listConnectedApps',
      tags,
      summary: 'Apps connected to this organization as you',
      description: `For any active member of the organization; no permission is needed. 403 for a caller who is not one. The apps you connected to this organization, each with the scopes you granted and when.`,
      response: { 200: ConnectedAppList, ...refusals(403) },
    },
    handler: async (req) => organizations.listConnectedApps(await resolveActor(container, req)),
  });

  r.route({
    method: 'DELETE',
    url: '/api/access/connected-apps/:clientId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'revokeConnectedApp',
      tags,
      summary: 'Disconnect an app',
      description: `For any active member of the organization; no permission is needed. 403 for a caller who is not one. Revokes your consent and tokens for the app in this organization; its next call is refused. 404 when you have no connection to that app.`,
      params: ClientIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      await organizations.revokeConnectedApp(
        req.params.clientId,
        await resolveActor(container, req),
      );
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/access/api-keys',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listApiKeys',
      tags,
      summary: 'Your API keys for this organization',
      description: `Requires \`api_keys:read\`. Your keys for this organization with their role and expiry. The key itself is never returned again after it is created.`,
      response: { 200: ApiKeyList, ...refusals(403) },
    },
    handler: async (req) => organizations.listApiKeys(await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/access/api-keys',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createApiKey',
      tags,
      summary: 'Create an API key',
      description: `Requires \`api_keys:write\` and a signed-in person: a request made with an API key or an app token gets 403. The key acts as you in this organization with the permissions of the role given, never beyond what you hold at the time of each request. Send it in the \`x-api-key\` header or as \`Authorization: Bearer <key>\`; every route under /api and /mcp accepts it. 403 when the role holds a permission you hold nowhere; 404 when the organization has no such role. The key is returned once.`,
      body: CreateApiKey,
      response: { 201: CreatedApiKey, ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const created = await organizations.createApiKey(
        req.body,
        await resolveActor(container, req),
      );
      return reply.code(201).send(created);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/access/api-keys/:apiKeyId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteApiKey',
      tags,
      summary: 'Revoke an API key',
      description: `Requires \`api_keys:delete\`. 404 when the key is not one of yours in this organization.`,
      params: ApiKeyIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      await organizations.deleteApiKey(req.params.apiKeyId, await resolveActor(container, req));
      return reply.code(204).send();
    },
  });
}
