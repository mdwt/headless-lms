---
"@headless-lms/core": minor
"@headless-lms/adapter-db": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
---

Workflows, webhooks, their runs, integration connections, devices, the profile and assets are read through queries, and uploads have one flow.

**Reshaped**

- `listAutomations`, `GET /api/automations`: lists workflows only and takes no `kind` filter. Each row has `orgId`, `id`, `name`, `description`, `triggers`, `actions` (each `type`, `input`), `enabled`, `filter`, `createdAt` and `updatedAt`. `kind` is gone from the row. Webhooks are read at `/api/automations/webhooks`.
- `getAutomation`, `GET /api/automations/:id`: one workflow in the shape of a list row. A webhook's id answers 404.
- `createAutomation` and `updateAutomation` return the workflow as `getAutomation` does.
- `listWebhooks`, `getWebhook`, `createWebhook` and `updateWebhook` return the same webhook fields as before (`orgId`, `id`, `url`, `events`, `description`, `enabled`, `createdAt`, `updatedAt`; `createWebhook` adds `secret`). `updateWebhook` returns the webhook as `getWebhook` reads it afterwards.
- `listAutomationRuns`, `GET /api/automations/:id/runs`: the query takes `page`, `pageSize`, `status` and `sort`. `sort` takes `startedAt`, `finishedAt` and `status`, each with `-` for descending; another value is a 400. `search` is no longer a parameter. Each row has `orgId`, `id`, `automationId`, `trigger`, `eventId`, `event` (`type`, `version`, `id`, `orgId`, `occurredAt`, `data`), `status`, `actionResults` (each `index`, `type`, `status`, `error`, `recipients`), `startedAt`, `finishedAt`, `createdAt` and `updatedAt`.
- `rerunAutomationRun` returns the run as a row of the runs list reads it after the rerun was dispatched.
- `listConnections`, `getConnection`, `connectIntegration`, `configureConnection` and `reconnectIntegration` return `orgId`, `id`, `integrationId`, `config`, `active`, `createdAt` and `updatedAt`, as before. The three commands return the connection as `getConnection` reads it afterwards.
- `listMemberDevices` and `registerMemberDevice` return one device shape: `id`, `provider`, `token`, `p256dh`, `auth`, `appId`, `environment` and `lastSeenAt`. `registerMemberDevice` did not return `lastSeenAt` before.
- `getMemberProfile` and `updateMemberProfile` return `userId`, `displayName`, `headline`, `bio`, `imageAssetId`, `imageUrl`, `extra`, `createdAt` and `updatedAt`. `createdAt` and `updatedAt` are null until the profile is first saved; they were the Unix epoch before. `imageAssetId` is null when the photo was uploaded in another organization.
- `requestUpload`, `POST /api/uploads`: the body takes `source` (`library`, the default, or `member`) next to `filename`, `contentType` and `contentId`. `source: member` registers a file of the caller's own and needs no permission; `contentId` with it is a 400. The ticket's `asset` is the asset as `getAsset` reads it.
- `confirmAsset`, `POST /api/assets/:id/confirm`: also confirms a member upload, for its uploader only. A member upload of someone else answers 403 to a holder of `media:read` and 404 to anyone else. A member upload whose stored type or size is refused answers 400.
- `deleteAsset`, `DELETE /api/assets/:id`: also deletes the caller's own member upload without `media:delete`.
- `getAsset`, `GET /api/assets/:id`: also reads the caller's own member upload. An asset the caller may not read answers 404, where it answered 403.
- `listAssets`, `GET /api/assets`: `sort` takes `filename`, `size` and `createdAt`, each with `-` for descending; another value is a 400. `filename` sorts ignoring case.
- An asset has `orgId`, `id`, `kind`, `source`, `filename`, `contentType`, `size`, `status`, `uploadedBy`, `contentId`, `url`, `downloadUrl`, `createdAt` and `updatedAt` in every response. `url` is also set on a ready member upload when its uploader reads it.

**Removed**

- `requestMemberUpload`, `POST /api/member/uploads`. Use `requestUpload` with `source: member`.
- `finalizeMemberUpload`, `POST /api/member/uploads/:id/finalize`. Use `confirmAsset`.
- `deleteMemberUpload`, `DELETE /api/member/uploads/:id`. Use `deleteAsset`.
- `getDefaultNotificationCategories`, `GET /api/notification-categories/defaults`.
- The `kind` query parameter of `listAutomations`.

**MCP tools**

- `list_automations` returns workflows only, as `{ automations }`, and takes no input.
- Added `list_webhooks` and `get_webhook`.
- `list_automation_runs` takes `status` and `sort`, no `search`.
- `create_automation` and `update_automation` return the workflow, `update_webhook` returns the webhook and `rerun_automation_run` returns the run, each as the matching read returns it.
- `list_media` takes the asset list's `sort` keys.

**For code built on the packages**

- `@headless-lms/core/automations` exports `AutomationsQueries`, `automationsQueryAccess`, `publicRunEvent` and `CreatedWebhookSecret`. `AutomationsService` no longer has `list`, `get`, `listRuns`, `listWebhooks` and `getWebhook`. `createWebhook` returns `{ id, secret }`, `updateWebhook` returns nothing, and `rerun` returns the stored run with its whole event. `AutomationsRepository` no longer has `listByOrg` and `listRuns`. The types `Webhook`, `CreatedWebhook`, `AutomationsQuery`, `AutomationRunsQuery` and `Page` are no longer exported from `@headless-lms/core/automations`.
- `@headless-lms/core/integrations` exports `IntegrationsQueries` and `integrationsQueryAccess`. `IntegrationsService` no longer has `list` and `get`, and `ConnectionsRepository` no longer has `list`.
- `@headless-lms/core/identity` exports `IdentityQueries` and `identityQueryAccess`. `IdentityService` no longer has `profileOf`, and `updateProfile` returns nothing. `DevicesService` no longer has `list`. The type `UserProfileView` is gone.
- `@headless-lms/core/assets` exports `AssetsQueries`, `assetsQueryAccess`, `AssetScope`, `AssetReach`, `AssetLinks`, `createAssetLinks` and `PendingUpload`. `AssetsService` no longer has `list`, `get`, `requestMemberUpload`, `confirmOwn` and `removeOwn`. `requestUpload` takes `source` and returns a `PendingUpload` (the stored asset and the presigned request), `confirm` returns the stored asset, and `confirm` and `remove` apply the uploader's rule to a member upload. `AssetsRepository` no longer has `list`. The types `AssetView`, `MemberUploadInput`, `UploadTicket`, `AssetsQuery` and `Page` are no longer exported from `@headless-lms/core/assets`.
- `NotificationCatalog` from `@headless-lms/core/organizations` no longer has `defaults`.
- `@headless-lms/core/schemas` exports `automationListItemSchema`, `automationDetailSchema`, `automationRunListItemSchema`, `automationRunDetailSchema`, `automationRunEventSchema`, `automationRunSortSchema`, `webhookListItemSchema`, `webhookDetailSchema`, `connectionListItemSchema`, `connectionDetailSchema`, `deviceListItemSchema`, `deviceDetailSchema`, `pushProviderSchema`, `apnsEnvironmentSchema`, `profileDetailSchema`, `assetListItemSchema`, `assetDetailSchema` and `assetSortSchema`, with their types in `@headless-lms/core/types`. `webhookSchema`, `automationsQuerySchema`, `assetViewSchema` and `userProfileViewSchema` are gone. `automationRunsQuerySchema` and `assetsQuerySchema` take the named sort keys, and `requestUploadInputSchema` takes `source`.
- `@headless-lms/adapter-db` exports `DrizzleAutomationsQueries`, `DrizzleIntegrationsQueries`, `DrizzleIdentityQueries` and `DrizzleAssetsQueries`. `DrizzleAutomationsRepository` no longer has `listByOrg` and `listRuns`, `DrizzleConnectionsRepository` no longer has `list`, and `DrizzleAssetsRepository` no longer has `list`.
- The server's container has `queries.automations`, `queries.integrations`, `queries.identity` and `queries.assets`.
