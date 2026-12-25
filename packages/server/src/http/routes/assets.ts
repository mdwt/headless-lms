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
import { enforceLimit, fixedWindowLimit } from '../rate-limit.js';

const UPLOAD_PROTOCOLS = [
  '| `protocol` | Fields beside `asset`, `uploadUrl` and `expiresInSeconds` | What to do |',
  '|---|---|---|',
  '| `put` | `method`, `headers` | One PUT of the whole file with the headers. |',
  "| `chunked-put` | `chunkSize` | PUT the file in order, in chunks of `chunkSize` bytes, each with `Content-Range: bytes <first>-<last>/<total>`. The last chunk is whatever remains. A 308 means the upload is not complete: go on from the byte after the `Range` the answer reports, or from the end of the chunk you sent when the answer to a chunk carries no `Range` you can read. A browser may not be shown that header, and Mux's own client takes the chunk as stored then. A 308 that does not move the upload forward counts as a failed attempt. A 200 or 201 ends the upload. After a failed chunk, ask where the upload stands with an empty PUT whose `Content-Range` has `*` in place of `<first>-<last>`, and go on from the byte after the `Range` of the 308 you get back, or from the first byte when it carries none. |",
  '| `tus` | `create`, `headers`, `metadata`, `chunkSize` | Upload with the tus 1.0.0 protocol. When `create` is true, `uploadUrl` is a creation endpoint: create the upload there with `metadata`. When false, the upload exists: send its bytes to `uploadUrl`. `headers` go on every request. A `chunkSize` that is not null is the chunk size to use. |',
].join('\n');

export const UPLOAD_REQUESTS_PER_MINUTE = 120;
export const CONFIRMS_PER_MINUTE = 300;

export async function assetsRoutes(app: FastifyInstance, container: Container): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const assets = container.assets;
  const queries = container.queries.assets;
  const tags = ['Assets'];
  const uploadRequests = fixedWindowLimit({ windowSeconds: 60, max: UPLOAD_REQUESTS_PER_MINUTE });
  const confirms = fixedWindowLimit({ windowSeconds: 60, max: CONFIRMS_PER_MINUTE });

  r.route({
    method: 'POST',
    url: '/api/assets',
    schema: {
      operationId: 'requestUpload',
      tags,
      summary: 'Register a file you are about to upload and get a ticket to upload it',
      description: `Registers a pending asset, emits \`asset.created\` and returns the asset as \`getAsset\` reads it, with the ticket that says how to send its bytes. Send the file to \`uploadUrl\` the way \`protocol\` says, then confirm the asset.\n\n${UPLOAD_PROTOCOLS}\n\nEvery file that is not a library video gets a \`put\` ticket. A library video, a library file whose content type starts with \`video/\`, needs \`size\`, its size in bytes; which protocol its ticket has depends on the video host of the installation, and a client that uploads videos handles the protocol of that host. \`asFile: true\` keeps a library video as a plain file people can save instead of one that is streamed, and a video uploaded for a download or an event is always kept so; \`size\` and \`asFile\` are ignored for every other file.\n\nWho may upload what: a library file (\`source\` absent or \`library\`) needs \`media:write\`, or, when \`contentId\` names a course, download, community or event, the write permission of that item (\`courses:write\`, \`downloads:write\`, \`communities:write\`, \`events:write\`); 403 without one. A member upload (\`source: member\`) needs no permission: any active member of the organization registers a file of their own, of any type. A raster image (PNG, JPEG, GIF, WebP, AVIF) can be their profile photo, a post cover or a message attachment, and any upload can be shown in the body of their post. Only the uploader can confirm it or attach it. 400 when the body is invalid, \`contentId\` comes with \`source: member\`, a library video has no \`size\` or a \`size\` of 0, or the video host cannot take the file; the message says why. 404 when \`contentId\` is not a content item of the organization. 503 when the video host does not answer; nothing is registered.`,
      body: RequestUpload,
      response: { 201: UploadTicket, ...refusals(400, 403, 404, 503) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      enforceLimit(uploadRequests, `${actor.orgId}:${actor.id}`, reply);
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
        'Reads the stored size and content type, makes a pending asset `ready` and emits `asset.ready`. A ready asset is returned unchanged, and so is a pending one whose file has not arrived yet. A library video may come back `processing`, while its video host encodes it, or `failed`: each call on one that is `pending` or `processing` asks the video host again, so a client may repeat it until the video is `ready` or `failed`. A video host that does not answer leaves the video as it was. Returns the asset as `getAsset` reads it afterwards. Who may confirm what: a library file needs `media:read`, or the write permission of the content item it was uploaded for; 403 without one. A member upload is confirmed only by its uploader, with no permission: its file moves where the upload URL no longer reaches, and a file whose stored type differs from the declared one, or that is over its size limit (`MEMBER_IMAGE_MAX_BYTES` for images, `MEMBER_FILE_MAX_BYTES` for any other file), is deleted and answered with 400. For a member upload of someone else, 403 with `media:read` and 404 without. 404 when the organization has no asset with that id.',
      params: AssetIdParam,
      response: { 200: AssetDetail, ...refusals(400, 403, 404) },
    },
    handler: async (req, reply) => {
      const actor = await resolveActor(container, req);
      enforceLimit(confirms, `${actor.orgId}:${actor.id}`, reply);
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
        "Returns a page of assets, each with its media class, size, status, uploader, the content item it was uploaded for, a signed link that shows each ready file and a signed link that downloads a ready library file. `status` is `pending` until the file has arrived, `processing` while a video host encodes a library video, `ready` when the file can be used and `failed` when a library video could not be uploaded or encoded; only a `ready` file has links, and a `ready` video whose link could not be signed, for example because its video host is no longer set up, has none either. `host` names where the file is kept, and `delivery` says how `url` is played: `file` for the file itself, `hls` for the HLS manifest of a video on a host that streams it. A video whose host has no file to hand out has no `downloadUrl`. `durationSeconds`, `failureReason` and `processingPercent` are the length of a video, why it failed and how far its encoding is, each null when it does not apply or the host does not report it. With `media:read` it lists the whole library, or with `source: member` people's own uploads. Without `media:read` it needs `contentId` and lists the library files uploaded for that course, download, community or event to a caller who holds its write permission; a member's own upload is never listed through that permission. 403 when `contentId` is absent, `source` is `member`, or the caller holds no content write permission at all. 404 when the caller holds a content write permission but not the one of that item: an item of another type, another item, or none with that id. `downloadable=true` keeps the files that have a `downloadUrl`, which are the ones a download or an event can use. `delivery` keeps the files handed out as the file itself (`file`) or the library videos on a video host (`hls`). The filters `search`, `kind`, `source`, `contentId`, `downloadable` and `delivery` are combined, and all of them apply before paging. `sort` lists the sort keys; the default is newest first. 400 when a query parameter is invalid.",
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
        'Returns one asset in the shape of a row of the asset list: its `status` (`pending`, `processing`, `ready` or `failed`), its `host`, its links once it is `ready` (none for a video whose link could not be signed), with `delivery` saying whether `url` is the file itself (`file`) or an HLS manifest (`hls`), and for a library video its `durationSeconds`, `failureReason` and `processingPercent`. `downloadUrl` is null for a video whose host has no file to hand out. `media:read` reads every asset of the organization; the write permission of a content item reads the files uploaded for it; anyone reads a member upload of their own, with a signed link to it once it is ready. 403 for a caller who is not an active member of the organization. 404 when the organization has no asset with that id, and for an asset the caller may not read.',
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
        "Returns every place in content that uses the asset: the thumbnail of a course, download, community or event; a file of a lesson, download or event; the cover, background or icon of a space, each with the item's id and title. Empty when nothing uses it. Read with the same permissions as `getAsset`. 403 for a caller who is not an active member of the organization. 404 when the organization has no asset with that id, and for an asset the caller may not read.",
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
        'Deletes the asset and its stored file, with any public copy of it, and emits `asset.deleted`. Who may delete what: anyone deletes a member upload of their own; every other asset needs `media:delete`, 403 without it. 404 when the organization has no asset with that id. 409 while a content item, a profile, a post or a message still uses it; the message names where a content item uses it, and `listAssetUses` lists those uses.',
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
