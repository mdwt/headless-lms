// HTTP routes for the download content type. Request + response are validated
// against the shared contract schemas by the Zod type provider, and
// @fastify/swagger reads the same schemas to build the OpenAPI spec.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AddDownloadAsset,
  DownloadAssetParams,
  DownloadDetail,
  DownloadIdParam,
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

const NOT_ACTIVE = '403 for a person who has not accepted their invite to the organization.';
const READ_BACK = 'Returns the download with its files, as `getDownload` reads it.';

export async function downloadsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const content = container.content;
  const queries = container.queries.content;

  r.route({
    method: 'GET',
    url: '/api/downloads',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'listDownloads',
      tags: ['Content'],
      summary: 'List downloads',
      description: `For any member of the organization. Returns the downloads the caller can see: every download they hold \`downloads:read\` on, drafts included, and every published download an active grant opens to them, directly or through a bundle. A caller who can see none gets an empty page. Each download carries its cover URL, how many files it holds and their size together. Filters: \`search\` (title or category contains the text), \`status\`, \`category\`, \`granted\` to keep or leave out the downloads a grant opens, and \`permitted\` to keep or leave out the downloads the caller holds \`downloads:read\` on. Sort keys: \`title\`, \`slug\`, \`status\`, \`category\`, \`createdAt\`, \`updatedAt\`, each with \`-\` in front for descending; \`-createdAt\` when absent. ${NOT_ACTIVE}`,
      querystring: DownloadsQuery,
      response: { 200: DownloadsPage, ...refusals(403) },
    },
    handler: async (req) => queries.listDownloads(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/downloads/:downloadId',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'getDownload',
      tags: ['Content'],
      summary: 'Get a download with its files',
      description: `For a caller who holds \`downloads:read\` on the download, or holds an active grant that opens it while it is published. Returns the download with its cover URL and its files in order, each with its name, size, media type and a signed link that saves it. A file that is not ready and a video whose link could not be signed are left out. \`accessCount\` is the number of people who hold an active grant to it, directly or through a bundle, for every caller who may read the download. 404 when the download does not exist or the caller cannot see it. ${NOT_ACTIVE}`,
      params: DownloadIdParam,
      response: { 200: DownloadDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getDownload(req.params.downloadId, await resolveActor(container, req)),
  });

  r.route({
    method: 'POST',
    url: '/api/downloads',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'createDownload',
      tags: ['Content'],
      summary: 'Create a download',
      description: `Requires \`downloads:write\` on the org (403 otherwise). Creates a draft download without files and emits \`content.download.created\`. ${READ_BACK} 409 when a download with the same slug, made from the title, exists.`,
      body: CreateDownload,
      response: { 201: DownloadDetail, ...refusals(403, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const download = await content.createDownload(req.body, actor);
      return reply.code(201).send(await queries.getDownload(download.id, actor));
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
      description: `Requires \`downloads:write\` on the download (403 otherwise). Changes only the fields sent. \`status\` publishes or unpublishes the download, which makes its cover public or private again. Emits \`content.download.updated\`. ${READ_BACK} \`thumbnailAssetId\` must be a ready library image (409 otherwise); a file the download does not already use must be uploaded for it, or the caller needs \`media:read\` (403 otherwise). 404 when the download does not exist.`,
      params: DownloadIdParam,
      body: UpdateDownload,
      response: { 200: DownloadDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.updateDownload(req.params.downloadId, req.body, actor);
      return queries.getDownload(req.params.downloadId, actor);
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
      description: `Requires \`downloads:delete\` on the download (403 otherwise). Deletes the download with the grants made to it, and removes it from every bundle and space link. Its library files are kept. Emits \`content.download.deleted\`. 404 when the download does not exist.`,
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
    method: 'POST',
    url: '/api/downloads/:downloadId/assets',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'addDownloadAsset',
      tags: ['Content'],
      summary: 'Add a library file to a download',
      description: `Requires \`downloads:write\` on the download (403 otherwise). Adds the file after the last one and emits \`content.download.asset.added\`. ${READ_BACK} 409 when the file is not a ready library file, is already in the download, or is a video whose video host has no file to save: upload that video for the download instead. A file not uploaded for the download needs \`media:read\` (403 otherwise). 404 when the download does not exist.`,
      params: DownloadIdParam,
      body: AddDownloadAsset,
      response: { 200: DownloadDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.addDownloadAsset(req.params.downloadId, req.body, actor);
      return queries.getDownload(req.params.downloadId, actor);
    },
  });

  r.route({
    method: 'PUT',
    url: '/api/downloads/:downloadId/assets/order',
    preHandler: app.requireOrgSession,
    schema: {
      operationId: 'reorderDownloadAssets',
      tags: ['Content'],
      summary: "Reorder a download's files",
      description: `Requires \`downloads:write\` on the download (403 otherwise). Puts the files in the order sent and emits \`content.download.assets.reordered\`. ${READ_BACK} 409 when the ids sent are not every file of the download, once each. 404 when the download does not exist.`,
      params: DownloadIdParam,
      body: ReorderDownloadAssets,
      response: { 200: DownloadDetail, ...refusals(403, 404, 409) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.reorderDownloadAssets(req.params.downloadId, req.body.assetIds, actor);
      return queries.getDownload(req.params.downloadId, actor);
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
      description: `Requires \`downloads:write\` on the download (403 otherwise). Sets the name the download shows the file under; null shows the filename again. Emits \`content.download.asset.renamed\`. ${READ_BACK} 404 when the download does not exist or the file is not in it.`,
      params: DownloadAssetParams,
      body: RenameDownloadAsset,
      response: { 200: DownloadDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.renameDownloadAsset(
        req.params.downloadId,
        req.params.assetId,
        req.body.displayName,
        actor,
      );
      return queries.getDownload(req.params.downloadId, actor);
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
      description: `Requires \`downloads:write\` on the download (403 otherwise). Takes the file out of the download; the library file itself is kept. Emits \`content.download.asset.removed\`. ${READ_BACK} 404 when the download does not exist or the file is not in it.`,
      params: DownloadAssetParams,
      response: { 200: DownloadDetail, ...refusals(403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await content.removeDownloadAsset(req.params.downloadId, req.params.assetId, actor);
      return queries.getDownload(req.params.downloadId, actor);
    },
  });
}
