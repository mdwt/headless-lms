import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Container } from '../../app/container.js';
import {
  CreatedApiKey,
  CreatePlatformApiKey,
  CreatePlatformOrganization,
  PlatformOrganization,
  PlatformOrganizationDetails,
  PlatformOrganizationQuery,
  PlatformOrgIdParam,
  refusals,
  UpdatePlatformOrganization,
} from '../schemas/index.js';

export async function platformRoutes(app: FastifyInstance, container: Container): Promise<void> {
  app.addHook('onRequest', app.requirePlatform);
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['Platform'];
  const organizations = container.organizations;

  r.route({
    method: 'POST',
    url: '/api/platform/organizations',
    preHandler: app.requirePlatform,
    schema: {
      operationId: 'createPlatformOrganization',
      tags,
      summary: 'Create an organization and its first API key',
      description: `Requires the platform key as \`Authorization: Bearer <platform key>\`. Creates the organization, owned by the platform account, with its metadata and how the platform account appears in it: the name shown wherever the platform account is named in the organization, and the address its emails about the organization go to. Also creates an API key for the platform account with the Owner role and no expiry. The key is returned once. The organization starts with no app; create one with \`POST /api/apps\` and the returned key. 409 when the slug is in use.`,
      body: CreatePlatformOrganization,
      response: { 201: PlatformOrganization, ...refusals(400, 409) },
    },
    handler: async (req, reply) => {
      const created = await organizations.createPlatformOrganization(req.body);
      return reply.code(201).send({
        organization: {
          id: created.organization.id,
          name: created.organization.name,
          slug: created.organization.slug,
          createdAt: created.organization.createdAt,
          metadata: created.organization.metadata,
          platformAccount: created.organization.platformAccount,
        },
        apiKey: created.apiKey,
      });
    },
  });

  r.route({
    method: 'GET',
    url: '/api/platform/organizations',
    preHandler: app.requirePlatform,
    schema: {
      operationId: 'getPlatformOrganization',
      tags,
      summary: 'Find an organization by its slug',
      description: `Requires the platform key as \`Authorization: Bearer <platform key>\`. Returns the organization with that slug and its metadata, to recover the id of an organization whose creation response was lost. 404 when no organization has the slug or the organization was not created with the platform key.`,
      querystring: PlatformOrganizationQuery,
      response: { 200: PlatformOrganizationDetails, ...refusals(400, 404) },
    },
    handler: async (req) => {
      const org = await organizations.getPlatformOrganization(req.query.slug);
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        createdAt: org.createdAt,
        metadata: org.metadata,
        platformAccount: org.platformAccount,
      };
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/platform/organizations/:orgId',
    preHandler: app.requirePlatform,
    schema: {
      operationId: 'updatePlatformOrganization',
      tags,
      summary: 'Change how the platform account appears in an organization',
      description: `Requires the platform key as \`Authorization: Bearer <platform key>\`. Sets the name the platform account is shown under in the organization and the address its emails about the organization go to, and returns the organization. 404 when the organization was not created with the platform key.`,
      params: PlatformOrgIdParam,
      body: UpdatePlatformOrganization,
      response: { 200: PlatformOrganizationDetails, ...refusals(400, 404) },
    },
    handler: async (req) => {
      const org = await organizations.updatePlatformOrganization(req.params.orgId, req.body);
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        createdAt: org.createdAt,
        metadata: org.metadata,
        platformAccount: org.platformAccount,
      };
    },
  });

  r.route({
    method: 'POST',
    url: '/api/platform/organizations/:orgId/api-keys',
    preHandler: app.requirePlatform,
    schema: {
      operationId: 'createPlatformApiKey',
      tags,
      summary: 'Create another API key for an organization',
      description: `Requires the platform key as \`Authorization: Bearer <platform key>\`. Creates an API key for the platform account in the organization, with the Owner role and no expiry, to replace a lost or leaked one; revoke the old key with the new one. The key is returned once. 404 when the platform account is not an active member of the organization.`,
      params: PlatformOrgIdParam,
      body: CreatePlatformApiKey,
      response: { 201: CreatedApiKey, ...refusals(400, 404) },
    },
    handler: async (req, reply) => {
      const created = await organizations.createPlatformApiKey(req.params.orgId, req.body.name);
      return reply.code(201).send(created);
    },
  });
}
