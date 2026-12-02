---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Assets and integration connections are read through queries, and uploads have one flow for library files and a member's own files.

**Assets**

- An asset has `orgId`, `id`, `kind`, `source` (`library` or `member`), `filename`, `contentType`, `size`, `status`, `uploadedBy`, `contentId`, `url`, `downloadUrl`, `createdAt` and `updatedAt` in every response. `url` is a signed link to every ready file, member uploads included, for every caller who may read the asset; `downloadUrl` is set for a ready library file only.
- `requestUpload`, `POST /api/assets`: the body takes `filename`, `contentType`, `source` (`library`, the default, or `member`) and `contentId`. A library file needs `media:write`, or the write permission of the course, download, community or event named in `contentId`. `source: member` registers a file of the caller's own and needs no permission; `contentId` with it is a 400. The ticket has `asset` (the asset as `getAsset` reads it), `uploadUrl`, `method`, `expiresInSeconds` and `headers`.
- `confirmAsset`, `POST /api/assets/{assetId}/confirm`: returns the asset as `getAsset` reads it afterwards. A library file needs `media:read` or the write permission of its item. A member upload is confirmed by its uploader only; a member upload of someone else answers 403 to a holder of `media:read` and 404 to anyone else, and a member upload whose stored type or size is refused is deleted and answered with 400.
- `getAsset`, `GET /api/assets/{assetId}`: `media:read` reads every asset, the write permission of an item reads the files uploaded for it, and anyone reads their own member upload. 404 for an asset the caller may not read, where it answered 403.
- `deleteAsset`, `DELETE /api/assets/{assetId}`: also deletes the caller's own member upload without `media:delete`. Removing a file that a profile uses as its photo is refused with 409.
- `listAssets`, `GET /api/assets`: with `media:read` the whole library, or with `source=member` people's own uploads. Without `media:read` it needs `contentId` and lists the library files uploaded for that item to a caller who holds its write permission; a member's own upload attached to an item is never listed through that permission. 403 when `contentId` is absent, `source` is `member` or the caller holds no content write permission; 404 when the caller holds a content write permission but not the one of that item, whether the item is of another type, another item or none. Filters: `search`, `kind`, `source` and `contentId`. Sort keys: `filename` (ignoring case), `size` and `createdAt`; newest first by default.
- Files a post body shows count as in use, so the unattached-uploads job keeps them.

**Integrations**

- `listConnections`, `GET /api/integrations`, and `getConnection`, `GET /api/integrations/{integrationId}`: each connection has `orgId`, `id`, `integrationId`, `config`, `active`, `createdAt` and `updatedAt`. `connectIntegration`, `configureConnection` and `reconnectIntegration` return the connection as `getConnection` reads it afterwards. `invokeConnectionAction` returns `output` as free-form JSON.
- `@headless-lms/core/schemas` exports `assetListItemSchema`, `assetDetailSchema`, `assetSortSchema`, `assetsQuerySchema`, `requestUploadInputSchema` (with `source`), `uploadTicketSchema`, `connectionListItemSchema` and `connectionDetailSchema`, with their types in `@headless-lms/core/types`.
