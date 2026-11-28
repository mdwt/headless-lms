// HTTP routes for the download content type. Request + response are validated
// against the shared contract schemas by the Zod type provider, and
// @fastify/swagger reads the same schemas to build the OpenAPI spec.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AddDownloadAsset,
  Download,
  DownloadFile,
  DownloadFilesPage,
  LinkedFilesQuery,
  DownloadAssetParams,
  DownloadIdParam,
  DownloadSummary,
  DownloadsPage,
  DownloadsQuery,
  CreateDownload,
  RenameDownloadAsset,
  ReorderDownloadAssets,
  UpdateDownload,
  refusals,
} from '../schemas/index.js';
import { z } from 'zod';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

export async function downloadsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const content = container.content;

  r.route({
    method: 'GET',
    url: '/api/downloads',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listDownloads',
      tags: ['Content'],
      summary: 'List downloads',
      description: `Requires \`downloads:read\`. Every download, drafts included, filtered by status and category and searched by title.`,
      querystring: DownloadsQuery,
      response: { 200: DownloadsPage, ...refusals(400, 403) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.listDownloads(req.query, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/downloads/:downloadId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getDownload',
      tags: ['Content'],
      summary: 'Get a download',
      description: 'Requires `downloads:read`.',
      params: DownloadIdParam,
      response: { 200: Download, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.getDownload(req.params.downloadId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/downloads/:downloadId/summary',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getDownloadSummary',
      tags: ['Reporting'],
      summary: 'Summarize a download',
      description:
        'Requires `access:read`, or `downloads:read` on the download. The people with active access to it, directly or through a bundle (with `access:read`), and the number and total size of its files (with `downloads:read`); a part the caller cannot read is null. 404 for an unknown download.',
      params: DownloadIdParam,
      response: { 200: DownloadSummary, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.downloadSummary(req.params.downloadId, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/downloads',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createDownload',
      tags: ['Content'],
      summary: 'Create a download',
      description: `Requires \`downloads:write\`. The download starts as a draft. 409 when its slug is taken.`,
      body: CreateDownload,
      response: { 201: Download, ...refusals(403, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const download = await content.createDownload(req.body, actor);
      return reply.code(201).send(download);
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/downloads/:downloadId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'updateDownload',
      tags: ['Content'],
      summary: 'Update a download',
      description: `Requires \`downloads:write\`. Changes only the fields sent. \`thumbnailAssetId\` must be a ready library image (409 otherwise); null clears it. A file it does not already use must be uploaded for it, or the caller needs \`media:read\` (403 otherwise).`,
      params: DownloadIdParam,
      body: UpdateDownload,
      response: { 200: Download, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.updateDownload(req.params.downloadId, req.body, actor);
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/downloads/:downloadId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'deleteDownload',
      tags: ['Content'],
      summary: 'Delete a download',
      description: `Requires \`downloads:delete\`. Its library files survive.`,
      params: DownloadIdParam,
      response: { 204: z.void(), ...refusals(403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await content.removeDownload(req.params.downloadId, actor);
      return reply.code(204).send();
    },
  });

  r.route({
    method: 'GET',
    url: '/api/downloads/:downloadId/assets',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listDownloadAssets',
      tags: ['Content'],
      summary: "List a download's files",
      description:
        "Requires `downloads:read`. Its ready files, each with its file's name, type and size and a signed link that saves it under its shown name, in the order they were put in unless `sort` says otherwise. `search` matches the display name and the filename. 404 for an unknown download.",
      params: DownloadIdParam,
      querystring: LinkedFilesQuery,
      response: { 200: DownloadFilesPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return container.reporting.admin.downloadFiles(req.params.downloadId, req.query, actor);
    },
  });

  r.route({
    method: 'POST',
    url: '/api/downloads/:downloadId/assets',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'addDownloadAsset',
      tags: ['Content'],
      summary: 'Add a library file to a download',
      description: `Requires \`downloads:write\`. Added last. 409 when the file is not a ready library file or is already in the download. A file not uploaded for the download needs \`media:read\` (403 otherwise). Returns the download's files.`,
      params: DownloadIdParam,
      body: AddDownloadAsset,
      response: { 200: z.array(DownloadFile), ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.addDownloadAsset(req.params.downloadId, req.body, actor);
    },
  });

  // Static segment before the parameterised sibling. Fastify's radix router
  // prefers static either way; the ordering documents the intent.
  r.route({
    method: 'PUT',
    url: '/api/downloads/:downloadId/assets/order',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'reorderDownloadAssets',
      tags: ['Content'],
      summary: "Reorder a download's files",
      description: `Requires \`downloads:write\`. Send every file id of the download exactly once (409 otherwise). Returns the download's files.`,
      params: DownloadIdParam,
      body: ReorderDownloadAssets,
      response: { 200: z.array(DownloadFile), ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.reorderDownloadAssets(req.params.downloadId, req.body.assetIds, actor);
    },
  });

  r.route({
    method: 'PATCH',
    url: '/api/downloads/:downloadId/assets/:assetId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'renameDownloadAsset',
      tags: ['Content'],
      summary: "Set a file's display name within a download",
      description: `Requires \`downloads:write\`. Null falls back to the filename. Returns the download's files.`,
      params: DownloadAssetParams,
      body: RenameDownloadAsset,
      response: { 200: z.array(DownloadFile), ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.renameDownloadAsset(
        req.params.downloadId,
        req.params.assetId,
        req.body.displayName,
        actor,
      );
    },
  });

  r.route({
    method: 'DELETE',
    url: '/api/downloads/:downloadId/assets/:assetId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'removeDownloadAsset',
      tags: ['Content'],
      summary: 'Remove a file from a download',
      description: `Requires \`downloads:write\`. The library file itself survives. Returns the download's files.`,
      params: DownloadAssetParams,
      response: { 200: z.array(DownloadFile), ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      return content.removeDownloadAsset(req.params.downloadId, req.params.assetId, actor);
    },
  });
}
