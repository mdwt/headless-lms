// HTTP routes for bundles — named groupings of content items. Request +
// response are validated against the shared contract schemas by the Zod type
// provider, and @fastify/swagger reads the same schemas to build the OpenAPI
// spec.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AddBundleItem,
  BundleDetail,
  BundleIdParam,
  BundleItemParams,
  BundlesPage,
  BundlesQuery,
  CreateBundle,
  UpdateBundle,
  refusals,
} from '../schemas/index.js';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

const READ_BACK = 'Returns the bundle with its items, as `getBundle` reads it.';

export async function bundlesRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const content = container.content;
  const queries = container.queries.content;

  r.route({
    method: 'GET',
    url: '/api/bundles',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listBundles',
      tags: ['Content'],
      summary: 'List bundles',
      description: `Requires \`bundles:read\` (403 otherwise). Returns the bundles of the organization, each with the courses, downloads, communities and events it holds: their id, type and title, in the order they were added. Filter: \`search\` keeps names that contain the text. Sort keys: \`name\`, \`createdAt\`, \`updatedAt\`, each with \`-\` in front for descending; \`-createdAt\` when absent.`,
      querystring: BundlesQuery,
      response: { 200: BundlesPage, ...refusals(403) },
    },
    handler: async (req) => queries.listBundles(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/bundles/:bundleId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getBundle',
      tags: ['Content'],
      summary: 'Get a bundle with its items',
      description: `Requires \`bundles:read\` (403 otherwise). Returns the bundle with the courses, downloads, communities and events it holds: their id, type and title, in the order they were added. 404 when the bundle does not exist.`,
      params: BundleIdParam,
      response: { 200: BundleDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getBundle(req.params.bundleId, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/bundles',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createBundle',
      tags: ['Content'],
      summary: 'Create a bundle, optionally with initial content',
      description: `Requires \`bundles:write\` (403 otherwise). Creates the bundle and puts the items named in \`contentIds\` in it, all or nothing. Emits \`content.bundle.created\`, and \`content.bundle.item.added\` when it starts with items. ${READ_BACK} 404 when one of \`contentIds\` is not an item of the organization.`,
      body: CreateBundle,
      response: { 201: BundleDetail, ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const bundle = await content.createBundle(req.body, actor);
      return reply.code(201).send(await queries.getBundle(bundle.id, actor));
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/bundles/:bundleId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateBundle',
      tags: ['Content'],
      summary: 'Rename a bundle',
      description: `Requires \`bundles:write\` (403 otherwise). Changes the name and emits \`content.bundle.updated\`. ${READ_BACK} 404 when the bundle does not exist.`,
      params: BundleIdParam,
      body: UpdateBundle,
      response: { 200: BundleDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.updateBundle(req.params.bundleId, req.body, actor);
      return queries.getBundle(req.params.bundleId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/bundles/:bundleId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteBundle',
      tags: ['Content'],
      summary: 'Delete a bundle',
      description: `Requires \`bundles:delete\` (403 otherwise). Deletes the bundle and the grants made to it, so the access people had through it ends. Its items are kept. Emits \`content.bundle.deleted\`. 404 when the bundle does not exist.`,
      params: BundleIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await content.deleteBundle(req.params.bundleId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'POST',
    url: '/api/bundles/:bundleId/items',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'addBundleItem',
      tags: ['Content'],
      summary: 'Add content to a bundle',
      description: `Requires \`bundles:write\` (403 otherwise). Puts a course, download, community or event in the bundle; everyone who holds an active grant to the bundle can open it from then on. Adding an item the bundle already holds changes nothing. Emits \`content.bundle.item.added\`. ${READ_BACK} 404 when the bundle or the item does not exist.`,
      params: BundleIdParam,
      body: AddBundleItem,
      response: { 200: BundleDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.addBundleItem(req.params.bundleId, req.body.contentId, actor);
      return queries.getBundle(req.params.bundleId, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/bundles/:bundleId/items/:contentId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'removeBundleItem',
      tags: ['Content'],
      summary: 'Remove content from a bundle',
      description: `Requires \`bundles:write\` (403 otherwise). Takes the item out of the bundle; the item is kept and the access people had to it through the bundle ends. Emits \`content.bundle.item.removed\`. ${READ_BACK} 404 when the bundle does not exist.`,
      params: BundleItemParams,
      response: { 200: BundleDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.removeBundleItem(req.params.bundleId, req.params.contentId, actor);
      return queries.getBundle(req.params.bundleId, actor);
    },
  });
}
