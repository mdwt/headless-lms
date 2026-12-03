// HTTP routes for uploaded files: the organization's media library and each
// person's own uploads. Files are stored under the org's private prefix and
// served by signed storage URLs returned with each asset.
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AssetDetail,
  AssetIdParam,
  AssetsPage,
  AssetsQuery,
  AssetUseList,
  RequestUpload,
  UploadTicket,
  refusals,
} from '../schemas/index.js';
import type { Container } from '../../app/container.js';
import { resolveActor } from '../scope.js';

export async function assetsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const assets = container.assets;
  const queries = container.queries.assets;
  const tags = ['Assets'];

  r.route({
    method: 'POST',
    url: '/api/assets',
    schema: {
      operationId: 'requestUpload',
      tags,
      summary: 'Register a file you are about to upload and get a presigned upload URL',
      description:
        'Registers a pending asset, emits `asset.created` and returns the asset as `getAsset` reads it, with the presigned request that stores its bytes. Send the file to `uploadUrl`, then confirm the asset. Who may upload what: a library file (`source` absent or `library`) needs `media:write`, or, when `contentId` names a course, download, community or event, the write permission of that item (`courses:write`, `downloads:write`, `communities:write`, `events:write`); 403 without one. A member upload (`source: member`) needs no permission: any active member of the organization registers a file of their own, of any type. A raster image (PNG, JPEG, GIF, WebP, AVIF) can be their profile photo, a post cover or a message attachment, and any upload can be shown in the body of their post. Only the uploader can confirm it or attach it. 400 when the body is invalid or `contentId` comes with `source: member`. 404 when `contentId` is not a content item of the organization.',
      body: RequestUpload,
      response: { 201: UploadTicket, ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      const { asset, ...upload } = await assets.requestUpload(req.body, actor);
      return reply.code(201).send({ ...upload, asset: await queries.getAsset(asset.id, actor) });
    },
  });

  r.route({
    method: 'POST',
    url: '/api/assets/:assetId/confirm',
    schema: {
      operationId: 'confirmAsset',
      tags,
      summary: 'Confirm an upload completed',
      description:
        'Reads the stored size and content type, makes a pending asset `ready` and emits `asset.ready`. A ready asset is returned unchanged, and so is a pending one whose file has not arrived yet. Returns the asset as `getAsset` reads it afterwards. Who may confirm what: a library file needs `media:read`, or the write permission of the content item it was uploaded for; 403 without one. A member upload is confirmed only by its uploader, with no permission: its file moves where the upload URL no longer reaches, and a file whose stored type differs from the declared one, or that is over its size limit (`MEMBER_IMAGE_MAX_BYTES` for images, `MEMBER_FILE_MAX_BYTES` for any other file), is deleted and answered with 400. For a member upload of someone else, 403 with `media:read` and 404 without. 404 when the organization has no asset with that id.',
      params: AssetIdParam,
      response: { 200: AssetDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req) => {
      const actor = await resolveActor(container, req);
      await assets.confirm(req.params.assetId, actor);
      return queries.getAsset(req.params.assetId, actor);
    },
  });

  r.route({
    method: 'GET',
    url: '/api/assets',
    schema: {
      operationId: 'listAssets',
      tags,
      summary: "Browse the organization's uploaded files",
      description:
        "Returns a page of assets, each with its media class, size, status, uploader, the content item it was uploaded for, a signed link that shows each ready file and a signed link that downloads a ready library file. With `media:read` it lists the whole library, or with `source: member` people's own uploads. Without `media:read` it needs `contentId` and lists the library files uploaded for that course, download, community or event to a caller who holds its write permission; a member's own upload is never listed through that permission. 403 when `contentId` is absent, `source` is `member`, or the caller holds no content write permission at all. 404 when the caller holds a content write permission but not the one of that item: an item of another type, another item, or none with that id. The filters `search`, `kind`, `source` and `contentId` are combined, and all of them apply before paging. `sort` lists the sort keys; the default is newest first. 400 when a query parameter is invalid.",
      querystring: AssetsQuery,
      response: { 200: AssetsPage, ...refusals(400, 403, 404) },
    },
    handler: async (req) => queries.listAssets(req.query, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/assets/:assetId',
    schema: {
      operationId: 'getAsset',
      tags,
      summary: 'Get an asset',
      description:
        'Returns one asset in the shape of a row of the asset list. `media:read` reads every asset of the organization; the write permission of a content item reads the files uploaded for it; anyone reads a member upload of their own, with a signed link to it once it is ready. 403 for a caller who is not an active member of the organization. 404 when the organization has no asset with that id, and for an asset the caller may not read.',
      params: AssetIdParam,
      response: { 200: AssetDetail, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.getAsset(req.params.assetId, await resolveActor(container, req)),
  });

  r.route({
    method: 'GET',
    url: '/api/assets/:assetId/uses',
    schema: {
      operationId: 'listAssetUses',
      tags,
      summary: 'List where a file is used',
      description:
        "Returns every place that uses the asset, the places that refuse its deletion: the thumbnail of a course, download, community or event; a file of a lesson, download or event; the cover, background or icon of a space; the cover of a post or a file shown in its body, each with the item's id and title; a chat message attachment and a profile photo, by kind only. Empty when nothing uses it. Read with the same permissions as `getAsset`. 403 for a caller who is not an active member of the organization. 404 when the organization has no asset with that id, and for an asset the caller may not read.",
      params: AssetIdParam,
      response: { 200: AssetUseList, ...refusals(403, 404) },
    },
    handler: async (req) =>
      queries.listAssetUses(req.params.assetId, await resolveActor(container, req)),
  });

  r.route({
    method: 'DELETE',
    url: '/api/assets/:assetId',
    schema: {
      operationId: 'deleteAsset',
      tags,
      summary: 'Delete an asset nothing references',
      description:
        'Deletes the asset and its stored file, with any public copy of it, and emits `asset.deleted`. Who may delete what: anyone deletes a member upload of their own; every other asset needs `media:delete`, 403 without it. 404 when the organization has no asset with that id. 409 while a content item, a profile, a post or a message still uses it, with a message that names where it is used; `listAssetUses` lists every use.',
      params: AssetIdParam,
      response: { 204: z.void(), ...refusals(403, 404, 409) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      await assets.remove(req.params.assetId, actor);
      return reply.code(204).send();
    },
  });
}
