# @headless-lms/server

## 0.13.0

### Minor Changes

- [#71](https://github.com/mdwt/headless-lms/pull/71) [`c00d890`](https://github.com/mdwt/headless-lms/commit/c00d8901e0d852a4a6b4a1b5c7ab0b3108092580) Thanks [@mdwt](https://github.com/mdwt)! - Workflows, webhooks, their runs, integration connections, devices, the profile and assets are read through queries, and uploads have one flow.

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

- [#73](https://github.com/mdwt/headless-lms/pull/73) [`6712250`](https://github.com/mdwt/headless-lms/commit/6712250a310df30bb869cb814463746bcf179bbf) Thanks [@mdwt](https://github.com/mdwt)! - Courses, modules, activities, downloads, bundles and the content list are read through queries, at one URL each.

  A caller sees a course or a download when they hold `courses:read` or `downloads:read` on it, or when it is published and an active grant opens it to them, directly or through a bundle. The same endpoints serve the admin app and a member; `/api/member/courses` and `/api/member/downloads` are removed.

  **Reshaped**

  - `listCourses`, `GET /api/courses`: any member of the organization may call it and gets the courses they can see; a caller who sees none gets an empty page, no longer a 403. Each row has the course fields (`orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `category`, `thumbnailAssetId`, `settings`, `createdAt`, `updatedAt`), `thumbnailUrl`, `lessonCount` (published activities) and `progress` (`percent`, `completedLessons`, `startedLessons`, `completedAt`), which is null unless the caller holds an active grant to the course. The query takes `page`, `pageSize`, `search`, `status`, `category`, `granted` and `sort`. `granted=true` keeps the published courses a grant opens to the caller, `granted=false` the others. `sort` takes `title`, `slug`, `status`, `category`, `createdAt` and `updatedAt`, each with `-` for descending; another value is a 400.
  - `getCourse`, `GET /api/courses/:id`: the same row. 404, no longer 403, for a course the caller cannot see.
  - `createCourse` and `updateCourse` return the course as `getCourse` does. `updateCourse` takes `settings`, merged into the current settings.
  - `listModules`, `GET /api/courses/:courseId/modules`: each module has `orgId`, `id`, `courseId`, `title`, `seq`, `createdAt`, `updatedAt` and `activities`, each with `id`, `seq`, `title`, `type` and `published`. A caller without `courses:read` on the course gets the published activities only. 404 for a course the caller cannot see.
  - `createModule`, `reorderModules`, `updateModule`, `deleteModule`, `reorderActivities`, `createActivity`, `updateActivity` and `deleteActivity` return the modules as `listModules` does.
  - `listActivities`, `GET /api/courses/:courseId/activities`, and `getActivity`, `GET /api/courses/:courseId/activities/:activityId`: each activity has `orgId`, `id`, `moduleId`, `courseId`, `seq`, `settings`, `createdAt`, `updatedAt` and `files`, in order, each with `assetId`, `seq`, `url`, `filename`, `contentType`, `size` and `kind`. `files` replaces `assetUrls`. The list is ordered by module and then by position. A caller without `courses:read` on the course gets the published activities only.
  - `listDownloads`, `GET /api/downloads`: any member of the organization may call it and gets the downloads they can see. Each row has the download fields (`orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `category`, `thumbnailAssetId`, `createdAt`, `updatedAt`), `thumbnailUrl`, `fileCount` and `totalSize` in bytes. The query takes `page`, `pageSize`, `search`, `status`, `category`, `granted` and `sort`, as `listCourses` does.
  - `getDownload`, `GET /api/downloads/:downloadId`: the row of the list with `files`, in order, each with `assetId`, `seq`, `displayName`, `filename`, `contentType`, `size` and `url`, and `accessCount`, the number of people who hold an active grant to the download, null for a caller without `access:read`. 404, no longer 403, for a download the caller cannot see.
  - `createDownload`, `updateDownload`, `addDownloadAsset`, `reorderDownloadAssets`, `renameDownloadAsset` and `removeDownloadAsset` return the download as `getDownload` does, in place of the bare download or the list of its files.
  - `getBundle`, `GET /api/bundles/:bundleId`: the row of `listBundles`, with `items` (each `contentId`, `type`, `title`).
  - `createBundle`, `updateBundle`, `addBundleItem` and `removeBundleItem` return the bundle as `getBundle` does.
  - `listBundles`, `GET /api/bundles`: `sort` takes `name`, `createdAt` and `updatedAt`, each with `-` for descending; another value is a 400.

  **Removed**

  - `listMemberCourses`, `GET /api/member/courses`. Use `listCourses` with `granted=true`.
  - `getMemberCourse`, `GET /api/member/courses/:courseId`. Use `getCourse`.
  - `listMemberModules`, `GET /api/member/courses/:courseId/modules`. Use `listModules`.
  - `listMemberActivities`, `GET /api/member/courses/:courseId/activities`. Use `listActivities`.
  - `listMemberDownloads`, `GET /api/member/downloads`. Use `listDownloads` with `granted=true`.
  - `getMemberDownload`, `GET /api/member/downloads/:downloadId`. Use `getDownload`; its `files` replace `assets`, and the download fields are at the top level.
  - `listActivityOutline`, `GET /api/courses/:courseId/activity-outline`. `listModules` returns each activity's title and published flag.
  - `listActivityAssets`, `GET /api/courses/:courseId/activity-assets`. Each activity carries its `files`.
  - `listDownloadAssets`, `GET /api/downloads/:downloadId/assets`. `getDownload` returns the files.
  - `listBundleItems`, `GET /api/bundles/:bundleId/items`. `getBundle` returns the items.
  - `updateCourseSettings`, `PATCH /api/courses/:id/settings`. Send `settings` to `updateCourse`.

  **MCP tools**

  - `list_courses`, `list_downloads` and `list_bundles` take the filters and sort keys of their endpoints and declare the page they return.
  - `list_modules`, `create_module`, `rename_module`, `reorder_modules` and `delete_module` return `{ modules }`, each module with its activities.
  - `create_course` and `update_course` return the course. `update_course` takes `settings`; `update_course_settings` is removed.
  - `get_download` (was `list_download_files`) returns the download with its files. `create_download`, `update_download`, `add_download_file`, `rename_download_file`, `reorder_download_files` and `remove_download_file` return the same.
  - `create_bundle`, `rename_bundle`, `add_bundle_item` and `remove_bundle_item` return the bundle with its items. `list_bundle_items` is removed; `list_bundles` returns each bundle's items.

  **For code built on the packages**

  - `ContentQueries` and `contentQueryAccess` in `@headless-lms/core/content` also hold the course, module, activity, download, bundle and content list reads, with the scopes `ReadScope` (the scope of the event reads too), `DownloadDetailScope` and `ContentListScope`. `@headless-lms/core/schemas` exports `courseListItemSchema`, `courseDetailSchema`, `courseProgressSummarySchema`, `courseSortSchema`, `moduleListItemSchema`, `moduleActivitySchema`, `activityListItemSchema`, `activityDetailSchema`, `activityFileSchema`, `downloadListItemSchema`, `downloadDetailSchema`, `downloadSortSchema`, `bundleDetailSchema`, `bundleContentSchema` and `bundleSortSchema`, with their types in `@headless-lms/core/types`. `downloadFileSchema` no longer carries the link row's `orgId`, `id`, `downloadId`, `createdAt` and `updatedAt`. `courseViewSchema`, `downloadViewSchema`, `activityViewSchema` and `assetUrlsSchema` are gone, with `CourseView`, `DownloadView`, `ActivityView` and `AssetUrls`.
  - `DrizzleContentQueries` in `@headless-lms/adapter-db` serves these reads with the same ports as the event reads. `DrizzleContentRepository` no longer has `listCourses`, `listContent`, `listDownloads` and `listBundles`, `listActivitiesForCourse` takes no settings keys, and `listActivityAssetsForCourse` takes no activity id.
  - The server's container has `queries.content`.
  - `ContentService` no longer has `listContent`, `listCourses`, `getCourse`, `patchCourseSettings`, `listCourseActivityViews`, `getActivityView`, `listCourseActivityOutline`, `listCourseActivityAssets`, `listDownloads`, `getDownload`, `listDownloadAssets`, `listBundles` and `getBundle`. `findCourse`, `createCourse` and `updateCourse` return the course without `thumbnailUrl`, and `findDownload`, `createDownload` and `updateDownload` the download without it. `updateCourse` takes `settings`. `createModule` and `updateModule` return the module, `saveActivity` the activity, and `reorderModules`, `deleteModule`, `reorderActivities`, `deleteActivity`, the four download file commands, `addBundleItem` and `removeBundleItem` return nothing.
  - `MemberReportService` no longer has `listCourses`, `getCourse`, `listModules`, `listActivities`, `listDownloads` and `getDownload`.

- [#75](https://github.com/mdwt/headless-lms/pull/75) [`dbad972`](https://github.com/mdwt/headless-lms/commit/dbad972f14afdb25fb03d4175ee1c94560422943) Thanks [@mdwt](https://github.com/mdwt)! - Chats and messages are read through queries, a chat and a message each have one shape, and the chat routes leave `/api/member`.

  **The chat** is the same object from `listChats`, `getChat`, the commands that return a chat and the `chat.updated` event of the stream. It has `id`, `communityId`, `kind` (`direct` or `group`), `status` (`pending`, `open` or `closed`), `createdBy`, `lockedAt`, `lockedBy`, `createdAt`, `updatedAt`, `participants` (each `id`, `firstName`, `lastName`, `displayName`, `headline`, `image`, `imageAssetId`, `imageUrl`, `team`, `roleName`), `request`, `lastReadMessageId`, `unread`, `subscription` (`state`, `mutedUntil`, or null) and `lastMessage` (`id`, `orgUserId`, `body`, `createdAt`, `deletedAt`, or null). The chat's own fields are no longer nested under `chat`, and `orgId` and `participantIds` are gone: read the ids from `participants`. `request` is new: true for a pending direct chat someone else started.

  **The message** is the same object from `listMessages`, the commands that return a message and the `message.created` and `message.updated` events of the stream. It has `id`, `communityId`, `chatId`, `orgUserId`, `body`, `replyToId`, `clientId`, `editedAt`, `deletedAt`, `createdAt`, `updatedAt`, `sender` (the fields of a participant), `attachments` (each `assetId`, `url`), `reactions`, `viewerReaction`, `mentions` (each `orgUserId`, `name`) and `flags`: the open flags (each `id`, `reporter`, `reason`, `createdAt`, the shape posts and comments use) for a holder of `communities:moderate` on the community, null for everyone else. `orgId` is gone.

  **Moved**

  - `listChats`, `GET /api/communities/:communityId/chats` (was `listMemberChats`, `GET /api/member/communities/:communityId/chats`). The page also has `unread` and `requests`, the caller's totals in the community. The query takes `page`, `pageSize`, `requests` and `with`, an org user id that keeps only the direct chat with that person. A caller who is not a member of the community gets 404, no longer 403.
  - `getChat`, `GET /api/chats/:chatId` (was `getMemberChat`, `GET /api/member/chats/:chatId`). A caller who is not in the chat gets 404, no longer 403.
  - `listMessages`, `GET /api/chats/:chatId/messages` (was `listChatMessages`, `GET /api/member/chats/:chatId/messages`). A caller who is not in the chat gets 404, no longer 403.
  - `streamChatEvents`, `GET /api/communities/:communityId/chats/events` (was `streamMemberChatEvents`). `chat.updated` carries `chat` in the shape above, read for each viewer, and no longer `participants` next to it. `message.created` and `message.updated` carry the message in the shape above, with the viewer's own `viewerReaction`.
  - `startDirectChat`, `POST /api/communities/:communityId/chats/direct` (was `POST /api/member/chats/direct`) and `startGroupChat`, `POST /api/communities/:communityId/chats/group` (was `POST /api/member/chats/group`). The community is in the path, and `communityId` is no longer a body field. Both return the chat in the shape above.
  - `blockMember` and `unblockMember`, `PUT` and `DELETE /api/communities/:communityId/blocks/:orgUserId` (was under `/api/member`).
  - `addChatParticipant`, `acceptChat`, `leaveChat`, `sendChatTyping`, `sendChatMessage`, `markChatRead` and `setChatSubscription` are under `/api/chats/:chatId` (was `/api/member/chats/:chatId`). `addChatParticipant` and `acceptChat` return the chat in the shape above. `leaveChat` returns 204 with no body. `sendChatMessage` returns the message in the shape above.
  - `editChatMessage`, `deleteChatMessage`, `setMessageReaction`, `clearMessageReaction` and `flagMessage` are under `/api/messages/:messageId` (was `/api/member/messages/:messageId`). `editChatMessage` and `deleteChatMessage` return the message in the shape above.
  - `lockChat`, `POST /api/chats/:chatId/lock` (was `lockCommunityChat`, `POST /api/communities/:communityId/chats/:chatId/lock`) and `unlockChat`, `POST /api/chats/:chatId/unlock` (was `unlockCommunityChat`). Both return 204 with no body, in place of the chat row.
  - `resolveMessageFlags`, `POST /api/messages/:messageId/flags/resolve` (was `resolveCommunityMessageFlags`, `POST /api/communities/:communityId/messages/:messageId/flags/resolve`). It returns the message in the shape above with status 200, in place of a 204; a moderator reads it without being in the chat.
  - `flagMessage` returns the message in the shape above with status 200, in place of the flag with 201. Flagging a message a second time changes nothing.
  - The refusals of each command are declared: 400 for an invalid body and for naming yourself, attachments without a message or a request without a message, which the descriptions named as 409 before.

  **Removed**

  - `getMemberChatUnread`, `GET /api/member/communities/:communityId/chats/unread`. Read `unread` and `requests` from a page of `listChats`, or from the `unread` event of the stream.
  - `getMemberDirectChat`, `GET /api/member/communities/:communityId/chats/direct/:orgUserId`. Call `listChats` with `with=<orgUserId>`.
  - `getCommunityMessageQueue`, `GET /api/communities/:communityId/message-queue`. Flagged messages are `listFlags` with `type=message`.

  **MCP tools**

  - `lock_chat` and `unlock_chat` take `chatId` only and return nothing. `dismiss_message_flags` takes `messageId` and `resolution` only and returns the message in the shape above.
  - Removed `get_message_moderation_queue`.

  **For code built on the packages**

  - `@headless-lms/core/discussion` exports `ChatsQueries`, `ChatsPage` and `chatsQueryAccess`. The chat queries take the `CommunityScope` that posts, comments and flags take. `@headless-lms/core/schemas` exports `chatListItemSchema`, `chatDetailSchema`, `chatsQuerySchema`, `messageListItemSchema`, `messageDetailSchema` and `messagesQuerySchema`, with their types in `@headless-lms/core/types`. `messageViewSchema`, `liveMessageSchema`, `MessageView` and `LiveMessage` are gone.
  - `DrizzleChatsQueries` signs attachment links with `AssetLinks` from `@headless-lms/core/assets`, passed as `links`.
  - `@headless-lms/adapter-db` exports `DrizzleChatsQueries`. `DrizzleDiscussionRepository` no longer has `listChatsForUser`, `chatInboxRow`, `chatUnreadSummary`, `listMessages`, `messageAttachmentsOf`, `listOpenMessageFlags` and `messagesByIds`, and has `latestMessageBody`.
  - The server's container has `queries.chats`.
  - `ChatService` no longer has `listChats`, `chat`, `directChat`, `unreadSummary`, `messages`, `messageQueue`, `messageViews` and `liveChat`. `send`, `editMessage` and `deleteMessage` return the stored message row. `lock`, `unlock` and `resolveMessageFlags` no longer take a community id. `ChatServiceParams` takes `queries` and no longer `fileUrls`, and `images` needs `ownsImage` only.
  - `ChatLiveReads` has `messageFor(messageId, viewer)` and `chatFor(chatId, viewer)` in place of `messageViews` and `liveChat`. The types `ChatListQuery`, `ChatInboxRow`, `LiveChat` and `MessageQueue` are gone, and `ChatListItem` is exported from `@headless-lms/core/types`.

- [#75](https://github.com/mdwt/headless-lms/pull/75) [`dbad972`](https://github.com/mdwt/headless-lms/commit/dbad972f14afdb25fb03d4175ee1c94560422943) Thanks [@mdwt](https://github.com/mdwt)! - Comments on activities and on posts are one resource, read through queries, with one set of commands keyed by the comment.

  **One comment shape**

  Every list and every command returns the same comment: `id`, `parentId`, `activity` (`id`, `title`, `courseId`, `courseTitle`) or `post` (`id`, `title`, `spaceId`, `communityId`), `author` (with `team` and `roleName` on the comment's course or community), `authorEmail`, `body`, `status`, `removedBy`, `reactions`, `viewerReaction`, `mentions` (each `orgUserId`, `name`), `flags` (each `id`, `reporter`, `reason`, `createdAt`), `createdAt` and `updatedAt`.

  - `activity` is null for a comment on a post and `post` is null for a comment on an activity. They replace `activityId`, `postId` and `communityId`.
  - `viewerReaction` is null when you have no reaction; it was absent before.
  - `flags` holds the open flags for a caller who moderates the comment, and is null for everyone else.
  - `body` and `mentions` of a removed comment are null and empty, except for a caller who moderates it.
  - `authorEmail` is set for a holder of `courses:moderate` on the course of a comment on an activity, and null otherwise.

  **Added**

  - `approveComment`, `POST /api/comments/:commentId/approve`: publishes a comment awaiting review.
  - `restoreComment`, `POST /api/comments/:commentId/restore`: publishes a removed comment again.
  - `removeComment`, `POST /api/comments/:commentId/remove`: for the author or a moderator.

  **Reshaped**

  - `listComments`, `GET /api/comments`: lists the comments on the activities of the courses you hold `courses:moderate` on and on the posts you can see in the communities you hold `communities:moderate` on. Rows are comments in the one shape. The query takes `page`, `pageSize`, `search`, `sort`, `status`, `flagged` (was `reported`), `courseId`, `communityId`, `activityId` and `orgUserId`. `sort` takes `createdAt`, `updatedAt`, `status` and `title` (was `activityTitle`), each with `-` for descending; another value is a 400. `counts` has `pending`, `published`, `removed` and `flagged` (was `reported`). A caller who moderates nothing gets a 403.
  - `listActivityComments`, `GET /api/activities/:activityId/comments` (was `GET /api/member/activities/:activityId/comments`): takes `page` and `pageSize` and returns a page (`rows`, `total`, `page`, `pageSize`) with `config`, in place of `{ config, comments }`. Rows come in thread order, each top-level comment followed by its replies; the page size and `total` count top-level comments. An activity you cannot open is a 404.
  - `listPostComments`, `GET /api/posts/:postId/comments` (was `GET /api/member/posts/:postId/comments`): rows come in thread order and in the one shape.
  - `createActivityComment`, `POST /api/activities/:activityId/comments` (was `postComment`, `POST /api/member/activities/:activityId/comments`).
  - `createPostComment`, `POST /api/posts/:postId/comments` (was `POST /api/member/posts/:postId/comments`).
  - `editComment`, `PATCH /api/comments/:commentId` (was `PATCH /api/member/comments/:commentId`). `PATCH /api/comments/:commentId` no longer publishes a comment.
  - `setCommentReaction` and `clearCommentReaction`, `PUT` and `DELETE /api/comments/:commentId/reaction` (were under `/api/member`): return the comment, in place of `{ reactions, viewerReaction }`.
  - `flagComment`, `POST /api/comments/:commentId/flags` (was `reportComment`, `POST /api/member/comments/:commentId/reports`): returns the comment, in place of the flag. Flagging a comment a second time changes nothing, also after the first flag was resolved.
  - `resolveCommentFlags`, `POST /api/comments/:commentId/flags/resolve` (was under `/api/member`): returns the comment, in place of a 204, and writes the `resolution` from the body.

  **Removed**

  - `deleteComment`, `DELETE /api/member/comments/:commentId`, and `moderateRemoveComment`, `DELETE /api/comments/:commentId`. Use `removeComment`.
  - `publishComment`, `PATCH /api/comments/:commentId` with `{ status: "published" }`, `approveMemberComment` and `restoreMemberComment`. Use `approveComment` and `restoreComment`.
  - `dismissCommentReports`, `DELETE /api/comments/:commentId/reports`. Use `resolveCommentFlags`.
  - `replyToComment`, `POST /api/comments/:commentId/replies`. Create a comment with `parentId`.
  - `removeCommunityComment`, `restoreCommunityComment` and `resolveCommunityCommentFlags` under `/api/communities/:communityId/comments/:commentId`. Use `removeComment`, `restoreComment` and `resolveCommentFlags`.

  **MCP tools**

  - `list_comments` returns comments in the one shape, covers post comments in the communities you moderate, and filters on `flagged` and `communityId`.
  - Added `create_activity_comment`, `create_post_comment`, `approve_comment`, `restore_comment` and `dismiss_comment_flags`. `remove_comment` covers comments on posts. Each returns the comment.
  - Removed `publish_comment`, `dismiss_comment_reports`, `reply_to_comment`, `dismiss_post_comment_flags`, `remove_post_comment` and `restore_post_comment`.

  **For code built on the packages**

  - `@headless-lms/core/discussion` exports `CommentsQueries`, `commentsQueryAccess`, `CommentsScope` (a `CommunityScope` with `courses`) and `UNNAMED`. `@headless-lms/core/schemas` exports `commentViewSchema` in the new shape, `commentActivitySchema`, `commentPostSchema`, `flagViewSchema`, `commentCountsSchema`, `commentsSortSchema`, `listCommentsQuerySchema`, `commentThreadsQuerySchema` and `commentFlagSchema` (was `commentReportSchema`), with their types and `ActivityCommentsPage` and `CommentsPage` in `@headless-lms/core/types`. `commentListItemSchema` and `commentReportSummarySchema` are gone.
  - `@headless-lms/adapter-db` exports `DrizzleCommentsQueries` and `CommentsQueryPorts`. The server's container has `queries.comments`.
  - `DiscussionService` no longer has `activityComments`, `postComments`, `listComments`, `replyToComment` and `publish`. `postComment` returns the new comment's id; `edit`, `remove`, `restore`, `approve` and `setReaction` return nothing; `remove`, `restore` and `resolveFlags` (was `resolveReports`) no longer take where the comment must be, and `resolveFlags` takes the resolution; `flag` (was `reportComment`) returns the saved flag. `DiscussionServiceParams` no longer takes `fileUrls`, and `ActivityGetter` no longer has `listActivityOutline`.
  - `DiscussionRepository` no longer has `listCommentsByActivity`, `listCommentThreadsByPost`, `commentReactionsOf`, `listOpenCommentReports` and `listComments`. `insertCommentFlag` and `resolveCommentFlags` replace `insertCommentReport` and `resolveCommentReports`, and `findCommentFlag(orgId, commentId, orgUserId)` is new.
  - The types `ActivityComments`, `CommentReactions`, `CommentWithin`, `PostThreadsQuery`, `CommentListItem` and `CommentReportSummary` are gone, and `CommentReport` is now `CommentFlag`.

- [#76](https://github.com/mdwt/headless-lms/pull/76) [`630ae95`](https://github.com/mdwt/headless-lms/commit/630ae955226eb4dadd366c222da5193602c1f2ac) Thanks [@mdwt](https://github.com/mdwt)! - The members of a community and of a space, the caller's organization and the roles a caller can put on an API key are read through queries, one list per resource.

  **Added**

  - `getOrganization`, `GET /api/organizations/current`: the organization the request acts in, as `id`, `name`, `slug` and `createdAt`. For any active member of the organization, an API key or an app token included.
  - `listRoles`, `GET /api/organizations/roles`, takes `grantable`. `grantable=true` keeps the roles whose every permission the caller holds on the organization or on any content item, the roles the caller can put on an API key, and is open to a caller with `api_keys:write` who does not hold `roles:read`.

  **Reshaped**

  - `listCommunityMembers`, `GET /api/communities/:communityId/members`: the one list of the members of a community. A member is a person an active grant opens the published community to, directly or through a bundle, or who holds `communities:read` on it; the owner and admins are now listed. Open to a caller who holds `communities:read` or `communities:moderate` on the community or is a member of it, with 404 for anyone else; it needed `access:read`. Each row has `orgUserId`, `firstName`, `lastName`, `displayName`, `headline`, `bio`, `image`, `email`, `team`, `roleName` and `opensEverySpace`; `id` is now `orgUserId`. `email` is filled for a caller who holds `people:read` and null otherwise. The query takes `search`, `team`, `notInSpace`, `excluding` and `sort` (`name`, `firstName`, `lastName`, each with `-` for descending; `name` by default).
  - `listCommunitySpaceMembers`, `GET /api/communities/:communityId/spaces/:spaceId/members`: each placement with the person joined, as `id` (the placement), `orgUserId`, `firstName`, `lastName`, `displayName`, `headline`, `bio`, `image`, `email`, `team`, `roleName`, `status`, `source`, `createdAt` and `updatedAt`, and `counts` per status on the page. Open to a caller who can open the space or holds `communities:moderate` on the community; a moderator sees every placement, anyone else `active` ones only. `email` is filled for a caller who holds `people:read`. The query takes `status`, `search` and `sort` (`createdAt`, `updatedAt`, `name`, each with `-` for descending; `createdAt` by default).
  - `addCommunitySpaceMember`, `inviteCommunitySpaceMember`, `approveCommunitySpaceRequest`, `removeCommunitySpaceMember`, `requestSpaceMembership` and `acceptSpaceInvite` return the placement in the shape of a `listCommunitySpaceMembers` row. `declineCommunitySpaceRequest`, `refuseSpaceInvite` and `leaveSpace` delete the placement and answer 204 with no body.
  - `requestSpaceMembership`, `acceptSpaceInvite`, `refuseSpaceInvite` and `leaveSpace` moved from `/api/member/communities/:communityId/spaces/:spaceId/...` to `POST /api/communities/:communityId/spaces/:spaceId/requests`, `/accept`, `/refuse` and `/departure`.
  - `getMyPermissions`, `GET /api/access/permissions`, has `orgUserId`, the caller's org user id.
  - `getCommunity` and `listCommunities`: `memberCount` counts the members as `listCommunityMembers` lists them, holders of `communities:read` on the community included. A grant to a draft community no longer counts.
  - `createOrganization`, `updateOrganization`, `createPlatformOrganization` and `getPlatformOrganization` declare `createdAt` as a date-time. The value sent is unchanged.

  **Removed**

  - `listCommunitySpaceRoster`, `GET /api/communities/:communityId/spaces/:spaceId/roster`. Use `listCommunitySpaceMembers`.
  - `getMemberCommunityDirectory`, `GET /api/member/communities/:communityId/directory`. Use `listCommunityMembers`.
  - `getMemberViewer`, `GET /api/member/viewer`. Use `getMyPermissions`.
  - `getMemberOrg`, `GET /api/member/org`. Use `getOrganization`.
  - `listApiKeyRoles`, `GET /api/access/api-keys/roles`. Use `listRoles` with `grantable=true`.

  **MCP tools**

  - `list_community_members` returns the reshaped member rows, takes `team`, `excluding` and `sort`, and declares its output.
  - `list_space_members` returns placements with the person joined and `counts`, takes `status`, `search` and `sort`, and declares its output.
  - `add_space_member`, `invite_space_member`, `approve_space_request` and `remove_space_member` return the placement as `list_space_members` shows it and declare their output. `decline_space_request` returns nothing.
  - `list_roles` takes `grantable`.

  **For code built on the packages**

  - `@headless-lms/core/entitlements` exports `CommunityPeopleScope`, and `EntitlementsQueries` has `listCommunityMembers`, `listSpaceMembers` and `getSpaceMember`. `@headless-lms/core/organizations` exports `RolesScope`; `OrganizationsQueries.listRoles` takes a `RolesQuery` before the scope, and `OrganizationsQueries` has `getOrganization`. `@headless-lms/core/schemas` exports `communityMemberListItemSchema`, `communityMemberSortSchema`, `communityMembersQuerySchema`, `spaceMemberListItemSchema`, `spaceMemberDetailSchema`, `spaceMemberSortSchema`, `spaceMembersQuerySchema`, `spaceMemberCountsSchema`, `spaceMembersPageSchema`, `rolesQuerySchema`, `organizationDetailSchema` and `viewerPermissionsSchema`, with their types in `@headless-lms/core/types`.
  - `DrizzleEntitlementsQueries` takes `roles` beside `fileUrls`. `CommunityPeopleScope` carries `reads` and `moderates` as `PermissionReach`.
  - `EntitlementsService` no longer has `listSpaceMembers`, and `EntitlementsRepository` no longer has `listSpaceMembers`; the type `SpaceMembersQuery` is gone from `@headless-lms/core/entitlements` and now names the query of the space member list in `@headless-lms/core/types`.
  - `OrganizationService` no longer has `portalIdentity`, `listOrgUserIds` and `listApiKeyRoles`. The types `OrgUserIdsQuery` and `ApiKeyRole` are gone from `@headless-lms/core/organizations`.
  - `@headless-lms/core/reporting/admin` is removed with `AdminReportService`, and `@headless-lms/adapter-db` no longer exports `DrizzleAdminRepository` and `DrizzleMemberRepository`. `MemberReportService` no longer has `directory` and `viewer`, `MemberReportServiceParams` no longer takes `repo`, `MemberReportRepository` is gone, and its `people` no longer needs `holders`, `permissionsOfMany` and `listOrgUserIds`. The reporting types `CommunityMember`, `CommunityMembersQuery`, `SpacePlacementStatus`, `SpaceRosterEntry`, `SpaceRosterPage`, `SpaceRosterQuery`, `SpaceRosterRow`, `PeopleReader`, `PermissionsReader`, `SpaceOpenersReader`, `DirectoryEntry`, `DirectoryQuery`, `DirectoryRow` and `MemberViewer` are gone, as are the repository methods `communityMembers`, `spaceRoster` and `directory`.

- [#70](https://github.com/mdwt/headless-lms/pull/70) [`8059e9f`](https://github.com/mdwt/headless-lms/commit/8059e9f480e1620f72c9c2f072ae1ba1aabe803b) Thanks [@mdwt](https://github.com/mdwt)! - Grants, event attendees, course learners and the enrollment series are read through entitlements queries, and an event is granted and revoked like any other content.

  **Added**

  - `listEnrollmentSeries`, `GET /api/entitlements/series`: the grants made per UTC day for the last `days` days (1 to 365, default 30), as an array of `date` (`YYYY-MM-DD`) and `count`, a point for every day. Without `contentId` it counts every grant of the organization and needs `analytics:read`. With `contentId` it counts the grants that open that course, download, community or event, to it or to a bundle that holds it now, and needs `progress:read` on it; 404 for an id the organization does not have. A grant counts on the day it was made or last made active again, whatever its status now.

  **Reshaped**

  - `listEntitlements`, `GET /api/entitlements`: each row has `orgId`, `id`, `orgUserId`, `bundleId`, `contentId`, `status`, `source`, `grantedAt`, `expiresAt`, `revokedAt`, `createdAt`, `updatedAt`, `firstName`, `lastName`, `email`, `image` and `target` (`type`, `id`, `title`). `status` is now the status as it reads at the time of the request, `active`, `expired` or `revoked`; it was the stored `active` or `revoked`. `image` and `target.id` are new. The query takes `bundleId`, and `sort` takes `grantedAt`, `expiresAt`, `status`, `source`, `firstName`, `lastName`, `email` and `contentTitle`, each with `-` for descending; another value is a 400. A caller who holds `progress:read` on the item in `contentId` but not `access:read` gets an empty page when the item is not a course; that was a 403.
  - `listCourseLearners`, `GET /api/courses/:courseId/learners`: the same fields as before (`id`, `firstName`, `lastName`, `email`, `image`, `status`, `source`, `grantedAt`, `expiresAt`, `revokedAt`, `totalActivities`, `completedActivities`, `progress`, `lastActivityAt`, `completedAt`, and `counts` on the page). The dates are date-times. The `name` sort is first name, then last name, then email.
  - `listEventAttendees`, `GET /api/events/:eventId/attendees`: the same fields as before (`orgUserId`, `name`, `avatarUrl`, `source`, `grantedAt`).
  - `grantEntitlement`, `POST /api/entitlements`, and `revokeEntitlement`, `POST /api/entitlements/revoke`, are the one way to grant and revoke an event: a person's own `orgUserId` registers them or cancels their registration, another id adds or removes an attendee. Their request and response are unchanged.

  **Removed**

  - `getEnrollmentSeries`, `GET /api/overview/enrollments`, and `getCourseEnrollmentSeries`, `GET /api/courses/:id/analytics/enrollments`. Use `listEnrollmentSeries`, with `contentId` for one course. The course series now also counts grants to a bundle that holds the course.
  - `addEventAttendee`, `POST /api/events/:eventId/attendees`, and `registerForEvent`, `POST /api/member/events/:eventId/register`. Use `grantEntitlement` with the event id as `contentId`.
  - `removeEventAttendee`, `DELETE /api/events/:eventId/attendees/:orgUserId`, and `cancelEventRegistration`, `POST /api/member/events/:eventId/unregister`. Use `revokeEntitlement` with the event id as `contentId`.

  **MCP tools**

  - `list_access` returns the reshaped grant rows and takes `bundleId` and the sort keys above.
  - `get_enrollment_trend` takes an optional `contentId` and returns `series`. Removed `get_course_enrollment_trend`; pass `contentId`.
  - Removed `add_event_attendee` and `remove_event_attendee`; use `grant_access` and `revoke_access` with the event id as `contentId`.
  - `list_access`, `grant_access`, `revoke_access`, `get_enrollment_trend`, `list_course_learners` and `list_event_attendees` declare their output.

  **For code built on the packages**

  - `@headless-lms/core/entitlements` exports `EntitlementsQueries`, `entitlementsQueryAccess` and `GrantsScope`. `@headless-lms/core/schemas` exports `grantStatusSchema`, `entitlementSortSchema`, `entitlementTargetTypeSchema`, `courseLearnerSchema`, `courseLearnerSortSchema`, `courseLearnersQuerySchema`, `courseLearnerCountsSchema`, `courseLearnersPageSchema`, `eventAttendeesQuerySchema`, `enrollmentPointSchema` and `enrollmentSeriesQuerySchema`, with their types in `@headless-lms/core/types`. `entitlementTargetSchema` has `id`.
  - `@headless-lms/adapter-db` exports `DrizzleEntitlementsQueries`. The server's container has `queries.entitlements`.
  - `EntitlementsService` no longer has `list`, and `EntitlementsServiceParams` no longer takes `people`. `grant` and `revoke` no longer take `contentType`. `EntitlementsRepository` no longer has `list`, and `lockGrant` is replaced by `lockActiveGrant`, which locks the grant and returns it only while it is active. The types `GrantsQuery` and `PeopleReader` are gone from `@headless-lms/core/entitlements`.
  - `AdminReportService` no longer has `enrollments`, `courseEnrollments`, `courseLearners` and `eventAttendees`, and `AdminReportServiceParams` no longer takes `fileUrls`. `MemberReportService` no longer has `eventAttendees`. The reporting types `CourseLearner`, `CourseLearnerRow`, `CourseLearnerSort`, `CourseLearnersPage`, `CourseLearnersQuery`, `LearnerGrantStatus`, `EnrollmentPoint`, `CourseEnrollmentPoint` and `EventAttendeeRow` are gone; `CourseLearner`, `CourseLearnerSort`, `CourseLearnersPage`, `CourseLearnersQuery` and `EnrollmentPoint` are exported from `@headless-lms/core/types`.
  - `OrgRoleSet` no longer has `holds`, and its `defaults` are the full role definitions.

- [#72](https://github.com/mdwt/headless-lms/pull/72) [`d259ae7`](https://github.com/mdwt/headless-lms/commit/d259ae723049352f01d484796637bed08980a08c) Thanks [@mdwt](https://github.com/mdwt)! - Events, communities and spaces are one resource each, read through queries.

  **Reshaped**

  - `listEvents`, `GET /api/events`: needs no permission. A caller gets every event they hold `events:read` on, the published and canceled events an active grant opens to them, and the published `public` events. Each row has `orgId`, `id`, `type`, `title`, `description`, `thumbnailAssetId`, `thumbnailUrl`, `status`, `startsAt`, `endsAt`, `timeZone`, `location`, `recording`, `settings` (`type`, `capacity`, `notifications`, `replay`), `createdAt`, `updatedAt`, `attendeeCount`, `placesLeft`, `attendees` (the first 10, each `orgUserId`, `name`, `avatarUrl`) and `attending`. `location` is null for a caller who neither attends nor holds `events:read` on the event; `recording` is null for them, and for an attendee until the event has ended with `settings.replay` on; `settings.notifications` is null without `events:read`. The query takes `page`, `pageSize`, `search`, `sort` (`startsAt`, `title`, each with `-` for descending), `status`, `from`, `to`, `when` (`upcoming` or `past`) and `attending`.
  - `getEvent`, `GET /api/events/:eventId`: the same fields plus `files`, the attached files in order, each with `id`, `eventId`, `assetId`, `seq`, `displayName`, `filename`, `contentType`, `size`, `url`, `createdAt` and `updatedAt`. `files` is empty for a caller who neither attends nor holds `events:read` on the event. 404 for an event the caller does not see.
  - `createEvent`, `updateEvent` and `cancelEvent` return the event as `getEvent` does. `addEventAsset`, `reorderEventAssets`, `renameEventAsset` and `removeEventAsset` return the event as `getEvent` does, in place of the list of files.
  - `getEventCalendar` moved to `GET /api/events/:eventId/calendar` (was `GET /api/member/events/:eventId/calendar`).
  - `listCommunities`, `GET /api/communities`: needs no permission. A caller gets every community they hold `communities:read` or `communities:moderate` on, and the published communities an active grant opens to them. Each row has the community fields (`orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `thumbnailAssetId`, `thumbnailUrl`, `settings`, `createdAt`, `updatedAt`) plus `memberCount`, `spaceCount` and `member`. `sort` takes `title`, `slug`, `status`, `createdAt` and `updatedAt`, each with `-` for descending; another value is a 400.
  - `getCommunity`, `GET /api/communities/:communityId`: the same fields; 404 for a community the caller does not see. `createCommunity` and `updateCommunity` return the community as `getCommunity` does.
  - `updateCommunity`, `PATCH /api/communities/:communityId`, takes `settings`: the direct-message settings and `digest`. Publish and unpublish with `status`.
  - `listSpaces`, `GET /api/communities/:communityId/spaces` (was `listCommunitySpaces`), and `getSpace`, `GET /api/communities/:communityId/spaces/:spaceId`: need no permission, for a caller who sees the community. Each space has `orgId`, `id`, `communityId`, `name`, `description`, `seq`, `accessRule`, `capacity`, `settings`, `coverAssetId`, `backgroundAssetId`, `iconAssetId`, `coverUrl`, `backgroundUrl`, `iconUrl`, `createdAt`, `updatedAt`, `topics`, `links` (each with `type` and `title`), `memberCount`, `standing` (the status of the caller's place, or null), `locked`, `full` and `subscription`. A space the caller cannot open has `locked` true, `description`, `capacity`, `settings` and `subscription` null, and `topics` and `links` empty. A `by_invite` space is left out unless the caller opens every space or holds a place in it that is not revoked.
  - `createSpace`, `updateSpace`, `setSpaceTopics`, `addSpaceLink`, `removeSpaceLink` and `reorderSpaceLinks` return the space as `getSpace` does, and `reorderSpaces` returns the spaces as `listSpaces` does.

  **Removed**

  - `listMemberEvents`, `GET /api/member/events`, and `getMemberEvent`, `GET /api/member/events/:eventId`. Read events with `listEvents` and `getEvent`. The `viewer` flags are gone: `attending` is on the event, and permissions come from `GET /api/access/permissions`.
  - `listEventAssets`, `GET /api/events/:eventId/assets`. The files are on `getEvent`.
  - `getMemberCommunityHome`, `GET /api/member/communities/:communityId/home`, and `getMemberSpace`, `GET /api/member/communities/:communityId/spaces/:spaceId`. Read the community with `getCommunity` and its spaces with `listSpaces` and `getSpace`.
  - `publishCommunity`, `unpublishCommunity` and `patchCommunitySettings`. Use `updateCommunity` with `status` or `settings`.

  **MCP tools**

  - `list_events` and `get_event` return the event fields above and take the list's filters. `create_event`, `update_event`, `cancel_event`, `add_event_file`, `rename_event_file`, `reorder_event_files` and `remove_event_file` return the event.
  - Added `get_community` and `get_space`. `list_communities` and `list_spaces` return the fields above; `list_spaces` and `reorder_spaces` return `{ spaces }`. `create_community` and `update_community` return the community, and the space tools return the space.
  - `update_community` takes `settings`. Removed `update_community_messaging` and `list_event_files`.

  **For code built on the packages**

  - `@headless-lms/core/content` exports `ContentQueries`, `contentQueryAccess`, the scopes `ReadScope`, `CommunitiesScope` and `SpacesScope`, `PermissionReach` and `eventCalendar(entry, now)`. `@headless-lms/core/schemas` exports `eventListItemSchema`, `eventDetailSchema`, `eventsQuerySchema`, `eventWhenSchema`, `eventCalendarEntrySchema`, `communityListItemSchema`, `communityDetailSchema`, `communitiesQuerySchema`, `communitySortSchema` and `spaceListItemSchema`, with their types in `@headless-lms/core/types`. `memberEventSchema`, `memberEventSummarySchema`, `memberEventViewerSchema`, `memberEventsQuerySchema`, `listEventsQuerySchema` and `listCommunitiesQuerySchema` are gone.
  - `@headless-lms/adapter-db` exports `DrizzleContentQueries`, which takes `roles`, `fileUrls` and the `AssetLinks` from `createAssetLinks` to sign the files and draft images it returns. `DrizzleContentRepository` no longer has `listEvents`, `findEventsByIds`, `listEventAssetsFor` and `listCommunities`, and `DrizzleMemberRepository` keeps only `directory`.
  - The server's container has `queries.content`.
  - `ContentService` no longer has `listEvents`, `getEvent`, `findEvents`, `listEventAssets`, `eventFilesFor`, `listCommunities`, `getCommunity`, `getSpace`, `getCommunitySpace`, `publishCommunity`, `unpublishCommunity` and `patchCommunitySettings`. `createEvent`, `createCommunity` and `createSpace` return the new id, and the other event, community and space commands return nothing. `lookupEvent(orgId, eventId)` and `lookupSpace(orgId, spaceId)` return the stored event and the stored space with its topics and links, or null, for a rule check in another context; entitlements and discussion use them in place of `getEvent` and `getSpace`.
  - `MemberReportService` no longer has `getEvent`, `listEvents`, `eventCalendar`, `eventAttendees`, `communityHome` and `communitySpace`, `MemberReportServiceParams` no longer takes `subscriptions`, `apps` and `now`, and the types `CommunityHome`, `CommunityHomeSpace`, `CommunityViewer`, `LockedCommunitySpace` and `OpenCommunitySpace` are gone.

- [#68](https://github.com/mdwt/headless-lms/pull/68) [`361bbd1`](https://github.com/mdwt/headless-lms/commit/361bbd1d8a5dfd5e38a7dc5e20212386b327a605) Thanks [@mdwt](https://github.com/mdwt)! - The people of an organization are one resource, read through queries.

  **Added**

  - `getPerson`, `GET /api/organizations/people/:orgUserId`: one person in the shape of a row of the people list. 404 for an id the organization does not have.

  **Reshaped**

  - `listPeople`, `GET /api/organizations/people` (was `listTeam`): every person of the organization, invited people included. Each row has `id`, `firstName`, `lastName`, `email`, `image`, `status` (`active` or `invited`), `joinedAt`, `invitedAt`, `orgRole` (`key`, `name`), `isOwner`, `items` (each `contentId`, `contentType`, `title`, `roleKey`, `roleName`), `entitlementCount`, `avgProgress` and `lastActiveAt`. `joinedAt` is null for an invited person, and the dates are date-times. The query takes `page`, `pageSize`, `search`, `sort`, `status`, `orgRole`, `team` and `withoutAccessTo`. `status` and `orgRole` take several values, repeated or separated by commas. `orgRole` (was `roleKey`) filters on the org role only, `member` included. `team=true` keeps the people the old list returned. `sort` takes `name`, `firstName`, `lastName`, `email`, `role`, `status`, `joinedAt`, `invitedAt`, `entitlementCount`, `avgProgress` and `lastActiveAt`, each with `-` for descending; another value is a 400.
  - `listRoleHolders`, `GET /api/organizations/content/:contentId/roles` (was `listRolesOn`): takes `page` and `pageSize` and returns a page (`rows`, `total`, `page`, `pageSize`) in place of an array. Each row has `orgUserId`, `roleKey`, `roleName`, `contentId`, `contentType`, `firstName`, `lastName`, `email`, `image` and `communityMember`.
  - `setOrgRole`, `assignRole` and `unassignRole` return the person as `getPerson` does, in place of the list of their assignments.
  - `listRoles`, `getRole`, `createRole`, `updateRole` and `resetRole` return the same role fields as before (`key`, `name`, `description`, `base`, `levels`, `team`, `permissions`, `system`, `added`, `customized`, `holders`, `givable`). `holders` now has one definition in all five: the people who hold the role as their org role, on their pending invite or on a content item, each counted once. Member is counted.
  - `deleteRole`, `DELETE /api/organizations/roles/:key`, is refused with a 409 while a pending invite carries the role, as it is while an assignment does. The count in the message is the people who hold the role, each counted once, plus the pending invites that carry it.
  - `image` on a person and on a role holder is the public URL of the profile photo the person set, or null. It was read from the sign-in provider's account before.

  **Removed**

  - `listStudents`, `GET /api/students`. Read students with `listPeople` and `orgRole=member`.
  - `getStudent`, `GET /api/students/:id`. Read one person with `getPerson`.
  - `listPersonRoles`, `GET /api/organizations/people/:orgUserId/roles`. `getPerson` returns the org role and the roles on content items.

  **MCP tools**

  - Added `list_people` and `get_person`, with the people list's filters and the person's fields.
  - `list_role_holders` (was `list_roles_on_content`) is paged and returns each holder's name, email and `communityMember`.
  - `set_org_role`, `assign_role` and `unassign_role` return the person. `list_roles`, `get_role`, `update_role`, `create_role` and `reset_role` return the one `holders` count.
  - Removed `list_students`, `list_team` and `list_person_roles`; use `list_people` and `get_person`. Removed `invite_student`; use `invite_person`.

  **For code built on the packages**

  - `@headless-lms/core/shared/queries` exports `QueryScope`, `QueryAccess`, `GuardedQueries` and `guardQueries`. `@headless-lms/core/organizations` exports `OrganizationsQueries`, `organizationsQueryAccess`, `OrgRoleSet` and `orgRoleSet`. `@headless-lms/core/schemas` exports `personListItemSchema`, `personDetailSchema`, `peopleQuerySchema`, `peopleSortSchema`, `itemRoleSchema`, `roleHolderListItemSchema`, `roleHoldersQuerySchema` and `roleDetailSchema`, with their types in `@headless-lms/core/types`.
  - `@headless-lms/adapter-db` exports `QueryDb` and `DrizzleOrganizationsQueries`. `DrizzleOrganizationsRepository` no longer has `findTeam`, `holdersOn` and `holderCounts`, and `DrizzleAdminRepository` no longer has `listStudents`, `getStudent` and `listTeamInviteEmails`.
  - The server's container has `queries.organizations`.
  - `OrganizationService` no longer has `listRoles`, `getRole`, `listTeam`, `listAssignments` and `listAssignmentsOn`. `updateRole`, `resetRole`, `setOrgRole`, `assignRole` and `unassignRole` return nothing, and `createRole` returns the new role's key. `findRole(orgId, key)` returns a role of the organization or null. `OrganizationServiceParams` takes `fileUrls`, and `GrantReader` and `ContentItemReader` are reduced to `holdsAnyGrant` and `contentTypeOf`. The types `Member`, `MembersQuery`, `MemberStatus`, `AssignmentView`, `RoleHolder`, `RoleView`, `TeamRow` and `TeamQuery` are gone; `ItemRole` and `Page` are exported from `@headless-lms/core/types`, no longer from `@headless-lms/core/organizations`.
  - `AdminReportService` no longer has `listStudents` and `getStudent`, and the types `Student`, `StudentRow`, `StudentItem` and `StudentsQuery` are gone.
  - `UserDetails` from identity no longer has `image`, and identity's repository no longer reads the sign-in provider's tables.
  - `OrganizationService.getOrgUsersByEmails`, `IdentityService.getUsersByEmails` and `IdentityRepository.findUsersByEmails` are gone; the removed student list was their only caller.

- [#75](https://github.com/mdwt/headless-lms/pull/75) [`dbad972`](https://github.com/mdwt/headless-lms/commit/dbad972f14afdb25fb03d4175ee1c94560422943) Thanks [@mdwt](https://github.com/mdwt)! - Posts are one resource with one list, read through queries, and the open flags of a community are one list.

  **Added**

  - `listPosts`, `GET /api/communities/:communityId/posts`: the posts of a community in the spaces the caller can open. It returns published posts, the caller's own posts in every status and, for a holder of `communities:moderate` on the community, pending and removed posts. The query takes `page`, `pageSize`, `sort`, `status`, `spaceId`, `topicId`, `author`, `bookmarked` and `flagged`. `status` takes several values, repeated or separated by commas. `author` takes `me` or an org user id. `flagged` requires `communities:moderate` on the community and is a 403 without it. `sort` takes `pinned` (the default: pinned first, then newest published), `publishedAt`, `createdAt`, `bookmarkedAt` and `flaggedAt`, the last four also with `-` for the reverse order; another value is a 400. 404 for a caller who is not a member of the community.
  - `listFlags`, `GET /api/communities/:communityId/flags`: one row per open flag on a post, a comment on a post or a chat message of the community, for a holder of `communities:moderate` who is a member of it. Each row has the flag (`id`, `reporter`, `reason`, `createdAt`), `type` (`post`, `comment` or `message`) and `item`. A post row's `item` has `id`, `title`, `body`, `status`, `author` and `createdAt`, with `space` (`id`, `name`). A comment row's `item` has `id`, `postId`, `postTitle`, `body`, `status`, `author` and `createdAt`, with `space`. A message row's `item` has `id`, `body`, `deletedAt`, `attachments` (each `assetId`, `url`), `author` and `createdAt`, with `chat` (`id`, `kind`, `lockedAt`, `participantCount`). The page also has `counts` (`post`, `comment`, `message`): how many items of each kind carry an open flag. The query takes `page`, `pageSize`, `type` and `spaceId`. Items come in the order they were first flagged, with the flags of one item next to each other.

  **Reshaped**

  - A post (`getPost`, each row of `listPosts`, and the answer of every post command that returns the post) gains `space` (`id`, `name`) and `flags`. `flags` holds the open flags, oldest first, each in the one flag shape a comment's `flags` also uses (`id`, `reporter`, `reason`, `createdAt`), for a holder of `communities:moderate` on the community, and is null for anyone else. The other fields are unchanged: `orgId`, `id`, `communityId`, `spaceId`, `orgUserId`, `author`, `topicId`, `title`, `body`, `extra`, `coverAssetId`, `coverUrl`, `status`, `scheduledAt`, `publishedAt`, `removedBy`, `pinned`, `commentsClosed`, `reactionsEnabled`, `assets`, `reactions`, `viewerReaction`, `commentCount`, `subscription`, `bookmarked`, `mentions`, `createdAt` and `updatedAt`.
  - Every operation on one post is keyed by the post id under `/api/posts/:postId`: `getPost` (`GET`), `updatePost` (`PATCH`), `submitPost`, `schedulePost`, `unschedulePost`, `pinPost`, `unpinPost`, `closePostComments` (`/comments/close`), `openPostComments` (`/comments/open`), `setPostReactionPolicy` (`PUT /reactions`), `setPostReaction` and `clearPostReaction` (`PUT` and `DELETE /reaction`), `setPostSubscription` (`PUT /subscription`), `bookmarkPost` and `unbookmarkPost` (`POST` and `DELETE /bookmark`) and `flagPost` (`POST /flags`). They were under `/api/member/posts/:postId`.
  - `createPost` is `POST /api/communities/:communityId/spaces/:spaceId/posts` (was under `/api/member`).
  - `approvePost`, `removePost`, `restorePost` and `resolvePostFlags` are `POST /api/posts/:postId/approve`, `/remove`, `/restore` and `/flags/resolve` (were `approveCommunityPost`, `removeCommunityPost`, `restoreCommunityPost` and `resolveCommunityPostFlags` under `/api/communities/:communityId/posts/:postId`). The path no longer names the community.
  - `setPostReaction` and `clearPostReaction` return the post, whose `reactions` and `viewerReaction` carry the new counts, in place of the counts alone.
  - `flagPost` returns the post with status 200, in place of the flag with 201, and `resolvePostFlags` returns the post with status 200, in place of a 204. For a moderator the post's `flags` shows the change at once. Flagging a post a second time changes nothing.

  **Removed**

  - `getMemberFeed`, `GET /api/member/communities/:communityId/feed`. Use `listPosts` with `status=published`.
  - `getSpaceFeed`, `GET /api/member/communities/:communityId/spaces/:spaceId/feed`. Use `listPosts` with `status=published` and `spaceId`, and `topicId` for one topic. A space the caller cannot open, or an unknown topic, returns no rows in place of a 404.
  - `listOwnPosts`, `GET /api/member/communities/:communityId/own-posts`. Use `listPosts` with `author=me` and `sort=-createdAt`.
  - `listBookmarkedPosts`, `GET /api/member/communities/:communityId/bookmarks`. Use `listPosts` with `bookmarked=true` and `sort=-bookmarkedAt`.
  - `getCommunityQueue`, `GET /api/communities/:communityId/queue`, and `getCommunitySpaceQueue`, `GET /api/communities/:communityId/spaces/:spaceId/queue`. Posts awaiting review are `listPosts` with `status=pending`; flagged posts are `listPosts` with `flagged=true`, each with its `flags`; flags on posts, comments and messages are `listFlags`, with `spaceId` for one space.

  **MCP tools**

  - Added `list_posts`, `get_post` and `list_flags`, with the filters and fields of the endpoints.
  - `approve_post`, `remove_post`, `restore_post` and `dismiss_post_flags` take `postId` and no `communityId`, and each returns the post as `get_post` reads it.
  - Removed `get_space_moderation_queue` and `get_community_moderation_queue`; use `list_posts` with `status=pending` and `list_flags`.

  **For code built on the packages**

  - `@headless-lms/core/discussion` exports `PostsQueries`, `postsQueryAccess`, `FlagsQueries`, `flagsQueryAccess`, `FlagsPage`, `PostFileUrls`, `PostCoverFile`, `PostBodyFile`, `createPostFileUrls`, `READER_STATUSES` and `MODERATOR_STATUSES`, and the scope every discussion query takes: `CommunityScope`, `ContentReach`, `PermissionReach`, `communityScope` and `communityReach`. `createPostFileUrls` takes `AssetLinks` from `@headless-lms/core/assets` as `links`.
  - `@headless-lms/core/schemas` exports `postListItemSchema`, `postDetailSchema`, `postSpaceRefSchema`, `postsQuerySchema`, `postsSortSchema`, `flagListItemSchema`, `postFlagListItemSchema`, `commentFlagListItemSchema`, `messageFlagListItemSchema`, `flagItemTypeSchema`, `flagCountsSchema` and `flagsQuerySchema`, with their types in `@headless-lms/core/types`. `postViewSchema`, `flaggedCommentSchema`, `flaggedCommentViewSchema` and the types `PostView`, `FlaggedComment` and `FlaggedCommentView` are gone.
  - `@headless-lms/adapter-db` exports `DrizzlePostsQueries` and `DrizzleFlagsQueries`. `DrizzleDiscussionRepository` no longer has `listPublishedPosts`, `listPostsByAuthor`, `listBookmarkedPosts`, `listPendingPosts`, `pendingPostCounts`, `postReactionsOf`, `bookmarkedPostsAmong`, `listOpenPostFlags`, `flaggedPostCounts`, `listOpenCommentFlagsForSpaces`, `flaggedCommentCounts` and `publishedCommentCounts`.
  - The server's container has `queries.posts` and `queries.flags`.
  - `PostService` no longer has `spaceFeed`, `memberFeed`, `listOwn`, `listBookmarked`, `getPost`, `moderationQueue` and `communityModerationQueue`. `create`, `update`, `submit`, `schedule`, `unschedule`, `approve`, `remove`, `restore`, `pin`, `unpin`, `closeComments`, `openComments` and `setReactions` return the stored `Post`, and `setReaction` returns nothing. `approve`, `remove`, `restore` and `resolveFlags` no longer take a community id. `PostServiceParams` no longer takes `profiles` and `fileUrls`, and its `images` needs only `ownsImage`, `ownsUpload` and `syncPublicImages`. The types `PostReactions`, `BookmarkQuery`, `FeedQuery`, `PageQuery`, `SpaceModerationQueue`, `SpaceQueueCounts` and `CommunityModerationQueue` and the constant `MODERATION_QUEUE_LIMIT` are gone.

- [#74](https://github.com/mdwt/headless-lms/pull/74) [`93bc650`](https://github.com/mdwt/headless-lms/commit/93bc65071e93f937094a2848addb3fb901a57f3b) Thanks [@mdwt](https://github.com/mdwt)! - A person's progress, course and event analytics, the overview and community analytics are read through queries, each from one SQL statement. Progress counts an activity unless its settings say `published: false`, and the percent is completed published activities over all published activities, rounded and capped at 100, everywhere it appears: course progress, person progress, course analytics, the course learner list and `avgProgress` on a person.

  **Added**

  - `getPersonProgress`, `GET /api/organizations/people/:orgUserId/progress` (needs `people:read`): `orgUserId`, `enrolled`, `started`, `completed`, `avgProgress` and `courses`, one row per course an active grant opens to the person, by title: `courseId`, `title`, `totalActivities`, `completedActivities`, `progress`, `startedAt`, `lastActivityAt`, `completedAt`. Dates are date-times. 404 for a person the organization does not have.

  **Reshaped**

  - `getCourseProgress` (was `getMemberCourseProgress`), `GET /api/member/courses/:courseId/progress`: `courseId`, `totalActivities`, `completedActivities`, `progress`, `startedAt`, `lastActivityAt`, `completedAt` and `activities`, one entry per published activity in course order with `activityId`, `moduleId`, `status` (`not-started`, `in-progress` or `completed`), `startedAt`, `completedAt` and `position` (what the player last reported, or null). The `activities` and `positions` maps, `percent` and `completed` are gone. A caller who holds `courses:read` on the course gets it whatever its status, an unpublished course included; anyone else gets it only while it is published and an active grant opens it.
  - `getCourseAnalytics`, `GET /api/courses/:id/analytics`, now tagged Progress: adds `courseId`; `enrolled`, `started`, `completed`, `avgProgress` and `activities` (`activityId`, `title`, `moduleId`, `moduleTitle`, `started`, `completed`) as before, read in one statement.
  - `getEventAnalytics`, `GET /api/events/:eventId/analytics`: `eventId`, `attendees`, `bySource` (`self`, `manual`, `automation`, `bundle`), `revoked`, `grantsOverTime` (`date`, `count`). `capacity` is gone; read `settings.capacity` on the event.
  - `getOverview`, `GET /api/overview`: `publishedCourses`, `draftCourses`, `peopleWithAccess` (was `activeStudents`: people an active grant opens at least one content item to), `grantsExpiringSoon` (was `expiringSoon`: active grants expiring within 14 days), `upcomingEvents`.
  - `getCommunityAnalytics`, `GET /api/communities/:communityId/analytics`: `communityId`, `memberCount`, `activeMembers`, `messagesSent`, `flagsRaised`, `flagsResolved`, `grantsLapsed`, `grantsRenewed`. `postsPerSpace` and `commentsPerPost` are gone; a post carries its comment count.

  **Removed**

  - `getStudentAnalytics`, `GET /api/students/:id/analytics`. Use `getPersonProgress`.

  **MCP tools**

  - `get_dashboard` is renamed `get_overview` and returns the reshaped overview.
  - `get_student_analytics` is replaced by `get_person_progress`, which takes `orgUserId`.
  - `get_course_analytics`, `get_event_analytics` and `get_community_analytics` return the reshaped figures. All five declare their output.

  **For code built on the packages**

  - `@headless-lms/core/progress` exports `ProgressQueries`, `progressQueryAccess` and `OwnProgressScope`. `@headless-lms/core/reporting` exports `ReportingQueries` and `reportingQueryAccess`. `EntitlementsQueries` has `getEventAnalytics`.
  - `@headless-lms/core/schemas` exports `activityProgressStatusSchema`, `activityProgressSchema`, `courseProgressSchema`, `personCourseProgressSchema`, `personProgressSchema`, `courseActivityEngagementSchema`, `courseAnalyticsSchema`, `overviewSchema` and `communityAnalyticsSchema`, with their types in `@headless-lms/core/types`. `eventAnalyticsSchema` has `eventId` and no `capacity`.
  - `@headless-lms/adapter-db` exports `DrizzleProgressQueries` and `DrizzleReportingQueries`. The server's container has `queries.progress` and `queries.reporting`.
  - `CourseManagementService` has `findActivityCourseStructure`, which returns the course status, the activity's completion setting and the published activity ids by module. `ProgressService` no longer has `get` and `listByTargets`, `ProgressServiceParams` no longer takes `repo`, and `CourseReader` is `findActivityCourseStructure` only.
  - `AdminReportService` and `AdminReportRepository` no longer have `overview`, `courseAnalytics`, `studentAnalytics`, `communityAnalytics` and `eventAnalytics`, and `AdminReportServiceParams` no longer takes `events`. `MemberReportService` no longer has `courseProgress`, and `MemberReportServiceParams` no longer takes `progress`. The reporting types `OverviewStats`, `CourseAnalytics`, `CourseActivityEngagement`, `StudentAnalytics`, `StudentCourseProgress`, `CommunityAnalytics`, `EventAnalytics` and `CourseProgressView` are gone from the reporting entry points.

- [#66](https://github.com/mdwt/headless-lms/pull/66) [`c37b8a8`](https://github.com/mdwt/headless-lms/commit/c37b8a81227aa834cbdadf4d8329d2db57fc9214) Thanks [@mdwt](https://github.com/mdwt)! - Removes 27 `/api/member` routes that called the same core method as a route on the resource's main path. Both sets sat behind the same session check and the permission is checked in the core, so each operation now has one URL.

  - **Events**: creating, updating, canceling and deleting an event, its files, the attendee list and adding or removing an attendee are served by `/api/events` only. Removed: `createMemberEvent`, `updateMemberEvent`, `cancelMemberEvent`, `deleteMemberEvent`, `listMemberEventAssets`, `addMemberEventAsset`, `reorderMemberEventAssets`, `renameMemberEventAsset`, `removeMemberEventAsset`, `listMemberEventAttendees`, `addMemberEventAttendee`, `removeMemberEventAttendee`. The member event list, detail, calendar file, register and unregister routes stay.
  - **Space membership**: listing a space's members and adding, inviting, approving, declining and removing one are served by `/api/communities/:communityId/spaces/:spaceId` only. Removed: `listSpaceMembers`, `addSpaceMember`, `inviteSpaceMember`, `approveSpaceRequest`, `declineSpaceRequest`, `removeSpaceMember`.
  - **Post moderation**: approving, removing and restoring a post, resolving its flags and reading a space's queue are served by `/api/communities/:communityId` only. Removed: `approvePost`, `removePost`, `restorePost`, `resolvePostFlags`, `getSpaceQueue`. An author removes their own post with `removeCommunityPost`.
  - **Chat moderation**: the message queue, resolving a message's flags and locking or unlocking a chat are served by `/api/communities/:communityId` only. Removed: `getMemberMessageQueue`, `resolveMessageFlags`, `lockChat`, `unlockChat`.

### Patch Changes

- Updated dependencies [[`c00d890`](https://github.com/mdwt/headless-lms/commit/c00d8901e0d852a4a6b4a1b5c7ab0b3108092580), [`6712250`](https://github.com/mdwt/headless-lms/commit/6712250a310df30bb869cb814463746bcf179bbf), [`dbad972`](https://github.com/mdwt/headless-lms/commit/dbad972f14afdb25fb03d4175ee1c94560422943), [`dbad972`](https://github.com/mdwt/headless-lms/commit/dbad972f14afdb25fb03d4175ee1c94560422943), [`630ae95`](https://github.com/mdwt/headless-lms/commit/630ae955226eb4dadd366c222da5193602c1f2ac), [`8059e9f`](https://github.com/mdwt/headless-lms/commit/8059e9f480e1620f72c9c2f072ae1ba1aabe803b), [`d259ae7`](https://github.com/mdwt/headless-lms/commit/d259ae723049352f01d484796637bed08980a08c), [`361bbd1`](https://github.com/mdwt/headless-lms/commit/361bbd1d8a5dfd5e38a7dc5e20212386b327a605), [`dbad972`](https://github.com/mdwt/headless-lms/commit/dbad972f14afdb25fb03d4175ee1c94560422943), [`93bc650`](https://github.com/mdwt/headless-lms/commit/93bc65071e93f937094a2848addb3fb901a57f3b)]:
  - @headless-lms/core@0.14.0
  - @headless-lms/adapter-db@0.10.0
  - @headless-lms/adapter-auth@0.6.2
  - @headless-lms/adapter-defaults@0.5.9

## 0.12.0

### Minor Changes

- [#47](https://github.com/mdwt/headless-lms/pull/47) [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6) Thanks [@mdwt](https://github.com/mdwt)! - Admin reads that stay one page at any size. Every admin list now returns one page of rows together with the counts and names a screen shows, so a course or community with tens of thousands of people loads as fast as a small one.

  - **Course learners** (`listCourseLearners`): filter by grant status, sort by name, grant date, last activity or progress, and get the number of learners per status for the current search in `counts`. Each row carries `revokedAt` for a revoked grant.
  - **Revoke date**: grants record when they were revoked in a new `revokedAt` field, set on revoke and cleared when the grant is given again. Existing revoked grants are backfilled from when they last changed. Entitlement events and webhook payloads carry `revokedAt`; upgrade the API and its workers together, since workers on an earlier version reject the new field.
  - **Grants list** (`listEntitlements`): each row carries what it opens, as `target: { type, title }`, bundles included, plus the person's first name, last name and email. The person fields are filled in only for an actor who may see people (`people:read`, or `progress:read` on the course being listed); otherwise they are `null`, and search and sort ignore them.
  - **Comments** (`listComments`): the page carries `counts` per status and of comments with an open report, for the same scope and search, whatever `status` and `reported` are.
  - **Space roster** (`listCommunitySpaceRoster`, new): a space's places with each person's name and email, filtered by status, searched, and with `counts` per status. People whose role opens every space are left out.
  - **Community moderation queue** (`getCommunityQueue`, new, also an MCP tool): the queue of every space in a community in one read, with `counts` of pending posts, flagged posts and flagged comments per space. An optional `limit` (1 to 100, 100 by default) caps how many of each space's oldest entries each list returns. Flagged comments name their space, and the per-space queue (`getCommunitySpaceQueue`) now returns the flagged posts themselves in `flaggedPosts`.
  - **Content across types** (`listContent`, new): courses, downloads, communities and events in one list, searched and sorted by title, filtered by `type` and by a list of `ids`. Each type is listed only to an actor who may read it.
  - **Role holders** (`listRolesOn`): each holder comes with their first name, last name, email and avatar, and on a community with `communityMember`, whether they can open it (`null` on other content).
  - **Titles on rows that point at content**: space links carry `type` and `title`, in API responses and in space event and webhook payloads (events stored before the upgrade, without them, still parse); bundle rows (`listBundles`) carry their `items` with each item's type and title; the item roles on student and team rows carry the item's `title`.
  - **Course content**: the activity outline (`listActivityOutline`, new) returns only the settings keys asked for (an activity whose settings are not an object reads as `{}`), and one activity can be read on its own with only its own file links (`getActivity`, new).
  - **Pickers**: the student list can leave out people who already hold a content item (`withoutAccessTo`), and the community member list can leave out people who already have a place in a space (`notInSpace`).
  - **Performance**:
    - Course and community reads find their grants through the content and bundle indexes instead of scanning the organization's grants.
    - The student and course learner lists page their rows first and compute progress and last activity only for the rows on the page, so a deep page costs the same as the first.
    - Sorting students by progress, last activity or number of grants, and learners by progress or last activity, aggregates the figures in one pass instead of once per person.
    - Course analytics compute their totals and per-lesson figures in one pass each, and no longer group lessons by their whole content.
    - New indexes on `org_users.user_id` and on `progress_records (org_id, target_type, target_id)` keep people lists, pickers, course learners and course analytics fast in large organizations.
  - **Postgres JIT off by default**: the database pool runs `SET jit = off` on each new connection before using it, because compiling the admin queries cost far more than running them. Set `DATABASE_JIT=on` (or pass `jit: true` in `createDb`'s pool options) to keep the server's setting.
  - **Stable paging**: the grants, comments and bundles lists break ties on id, so rows with the same sort value no longer repeat or go missing across pages.
  - **Migrations**: two index migrations run first, then `entitlements.revoked_at` is added and backfilled under a 10 second lock timeout, so a blocked table lock fails the migration instead of queueing traffic behind it.

- [#47](https://github.com/mdwt/headless-lms/pull/47) [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6) Thanks [@mdwt](https://github.com/mdwt)! - Each context reads only its own data, and people come through organizations.

  **What an organization sees of a person.** An organization sees a person's profile only through an active org user of its own, read from identity on every read and never copied. For an invited person it sees only the email it typed on its own invite: first name, last name, photo, display name, headline and bio are `null` until they accept, whatever the person told another organization. This holds on every read that names people: the team list, role holders, grants, students, course learners, community members, space rosters, the member directory, event attendees, post and comment authors, mentions, chat participants, and the names in notifications and emails (an invited person is "A member" there).

  - Name sorts put invited people after everyone named, in invite email order. A name search matches an invited person only on their invite email.
  - People without a name sort last in both directions of a name sort (before, a descending name sort put them first).
  - Email templates get the recipient's name from organizations when the mail goes to an org user of an organization (invites, automation emails, notification emails): an invited recipient gets `firstName` and `lastName` `null`, and `recipient.id` is the org user id. Mail about a person's own account (sign-in links, password reset) still names them from their account.
  - Searches of people, content, media library files and comments match `%`, `_` and `\` literally instead of as wildcards.
  - The member directory is in the order of the name each person shows, and is searched by that name only.
  - `email` can now be `null` on `Member`, `RoleHolder`, `Student`, `CourseLearner`, `CommunityMember` and `SpaceRosterEntry`, and `authorEmail` on comments: an invited person whose invite is gone has no email the organization can see.
  - The team list (`GET /api/organizations/people`, `listTeam`) now filters by role and status, searches, sorts and pages in the database instead of loading the whole team. Its query parameters and response are unchanged.

  **For custom adapter authors (breaking).** Each context now has one repository port, and each repository reads only its own context's tables. Data from another context comes through that context's service.

  - `IdentityRepository` takes in the notification settings and device methods. `NotificationSettingsRepository` and `DevicesRepository` are gone. Renamed: `forUsers` → `findSettings`, `apply` → `applySettings`, `switchedOn` → `findSwitchedOn` (now returns user ids), `upsert` → `upsertDevice`, `listForUser` → `findDevices`, `usersWithDevices` → `findUsersWithDevices`, `deleteOwn` → `deleteOwnDevice`, `deleteMany` → `deleteDevices`. New: `findUsersByIds`, `findUsersByEmails`, `findUserIds`, `assetsInUse`.
  - `OrganizationsRepository` takes in every method of `RolesRepository` and `MembersRepository`, which are gone. `teamRows` → `findTeam`; `contentTypeOf` moved to content; `callerFacts` takes the identity user id; `holdersOn` returns role assignments. New: `findOrgUsers`, `findInvitesByEmails`, `findSettings`, `patchSettings`.
  - `SettingsRepository`, `SettingsService` and `DrizzleSettingsRepository` are gone. An organization's settings are read and written through `OrganizationsRepository.findSettings` / `patchSettings`, and content's through `ContentRepository.findSettings` / `patchSettings`.
  - `DiscussionRepository` takes in `PostRepository`, `ChatRepository`, `SubscriptionsRepository`, `MentionsRepository`, `DigestRunRepository` and `PostCommentReader`, which are gone, with one write scope `{ discussion, outbox }`. Renamed:
    - comments: `listByActivity` → `listCommentsByActivity`, `listThreadsByPost` → `listCommentThreadsByPost`, `reactionsOf` → `commentReactionsOf`, `setReaction` → `setCommentReaction`, `insertReport` → `insertCommentReport`, `listOpenReports` → `listOpenCommentReports`, `resolveReportsFor` → `resolveCommentReports`, `listOpenFlagsForSpaces` → `listOpenCommentFlagsForSpaces`. `listComments` takes the lessons in scope with their titles instead of joining them.
    - posts: `insert` → `insertPost`, `update` → `updatePost`, `updateIf` → `updatePostIf`, `find` → `findPost`, `findMany` → `findPosts`, `publishedBetween` → `publishedPostsBetween`, `listPublished` → `listPublishedPosts`, `listByAuthor` → `listPostsByAuthor`, `listBookmarked` → `listBookmarkedPosts`, `listPending` → `listPendingPosts`, `pendingCounts` → `pendingPostCounts`, `reactionsOf` → `postReactionsOf`, `setReaction` → `setPostReaction`, `bookmark` → `bookmarkPost`, `unbookmark` → `unbookmarkPost`, `bookmarkedAmong` → `bookmarkedPostsAmong`, `insertFlag` → `insertPostFlag`, `findFlag` → `findPostFlag`, `listOpenFlags` → `listOpenPostFlags`, `resolveFlags` → `resolvePostFlags`.
    - chats: `findDirect` → `findDirectChat`, `listForUser` → `listChatsForUser`, `inboxRow` → `chatInboxRow`, `participants` → `chatParticipants`, `activeParticipants` → `activeChatParticipants`, `join` → `joinChat`, `markLeft` → `markLeftChat`, `setRead` → `setChatRead`, `unreadFor` → `chatUnreadFor`, `unreadSummary` → `chatUnreadSummary`, `memberStates` → `chatMemberStates`, `findByClientId` → `findMessageByClientId`, `attach` → `attachToMessage`, `attachmentsOf` → `messageAttachmentsOf`, `setReaction` → `setMessageReaction`, `reactionsOf` → `messageReactionsOf`, `block` → `blockMember`, `unblock` → `unblockMember`, `insertFlag` → `insertMessageFlag`, `findFlag` → `findMessageFlag`, `listOpenFlags` → `listOpenMessageFlags`, `resolveFlags` → `resolveMessageFlags`.
    - subscriptions: `upsert` → `upsertSubscription`, `remove` → `removeSubscription`, `forViewer` → `subscriptionsForViewer`, `ofItem` → `subscriptionsOfItem`.
    - mentions: `ofItem` → `mentionsOfItem`, `forItems` → `mentionsForItems`, `sync` → `syncMentions`, `removeItem` → `removeMentions`.
    - digest runs: `listRuns` → `listDigestRuns`, `advance` → `advanceDigestRun`.
    - new: `topicsInUse`, `assetsInUse`.
  - `AutomationsRepository` takes in `AutomationRunsRepository` and `NotificationsRepository`, which are gone. Renamed: `insert` → `insertRun`, `findById` → `findRunById`, `restart` → `restartRun`, `recordOutcome` → `recordRunOutcome`, `list` → `listRuns`; for notifications `insert` → `insertNotifications`, `page` → `listNotifications`, `find` → `findNotification`, `markSent` → `markDeliverySent`, `recordError` → `recordDeliveryError`, `markFailed` → `markDeliveryFailed`.
  - `EntitlementsRepository` reads only grants and space members, with the tx scope `{ entitlements, outbox }`. `hasAccess`, `listAccessibleContent` and `hasCommunityAccess` are replaced by `listGrantTargets`; `contentTypeOf`, `communitiesOpenedBy`, `communityIdsOpenedFor` and `openCommunityIds` are gone. `list` takes org user and target ids instead of joining people and content. `accessAmong`, `countActiveSpaceMembers`, `communityMemberIds` and `grantedOrgUserIds` take target ids; `listGrantsEndingBetween` and `orgIdsWithDueNotices` take the communities content gives. New: `orgIdsWithGrantsEndingBetween`.
  - `ContentRepository`: `topicsInUse` is gone; discussion answers which topics posts use, and `setSpaceTopics` refuses to remove a topic a post took in the meantime (the posts foreign key) with the same conflict. New: `contentTypeOf`, `listActivities`, `listContentTitles`, `findBundleItems`, `listCommunitiesWithBundles`, `assetsInUse`, `findSettings`, `patchSettings`.
  - `AssetsRepository`: `contentTypeOf` is gone, and `listUnreferencedMemberUploads` → `listMemberUploadsBefore`; content, discussion and identity each answer which of those files they use.
  - `AdminReportRepository` and `MemberReportRepository` return org user ids and no person fields; people are named through organizations. `MemberReportRepository.people` is gone; `AdminReportRepository.listTeamInviteEmails` is new.
  - `@headless-lms/adapter-db` no longer exports `DrizzleRolesRepository`, `DrizzleMembersRepository`, `DrizzleNotificationSettingsRepository`, `DrizzleDevicesRepository`, `DrizzlePostRepository`, `DrizzleChatRepository`, `DrizzleSubscriptionsRepository`, `DrizzleMentionsRepository`, `DrizzleDigestRunRepository`, `DrizzleNotificationsRepository`, `DrizzleSettingsRepository`, `orgUserProfileColumns`, `studentProfileColumns`, `studentFirstName` or `studentLastName`. Use the one repository of each context.
  - New service lookups other contexts use: `IdentityService.getUsersByIds`, `getUsersByEmails`, `listUserIds` and `assetsInUse`; `OrganizationService.getOrgUserProfilesByIds`, `listOrgUserIds`, `getOrgUsersByUserIds` and `getOrgUsersByEmails`; `ContentService.contentTypeOf`, `listContentTitles`, `getCourseSettings`, `findBundleItems`, `listCommunitiesWithBundles` and `assetsInUse`; `CourseManagementService.listActivityOutline`; `PostService.topicsInUse`; `DiscussionService.assetsInUse`. `OrgUserProfile` now carries the org user's status and the full profile, with a nullable `email`.

  **For integration authors who construct services themselves (breaking).** Constructor parameters changed:

  - Organizations
    - `OrganizationServiceImpl`: `roles` and `membersRepo` are gone (one `repo`); new `content: () => ContentItemReader` (`listContent`, `contentTypeOf`); `grants` (`GrantReader`) also needs `communityMembersAmong`.
    - `OrgNotificationCategories`: `settings` → `repo` (`OrganizationsRepository`'s `findSettings` and `patchSettings`).
  - Identity
    - `NotificationSettingsServiceImpl`: `repo` is the identity repository (`findSettings`, `applySettings`, `findSwitchedOn`); new `orgUsers` (`OrgUserReader`, `getOrgUsersByUserIds`).
  - Content
    - `ContentService`: new `postTopics: () => PostTopicReader` (`topicsInUse`).
    - `CommunityNotificationCategories`: `communities` and `settings` → `repo` (`ContentRepository`'s `findCommunityById`, `findSettings` and `patchSettings`).
  - Entitlements
    - `EntitlementsServiceImpl`: new `people` (`PeopleReader`: `getOrgUserProfilesByIds`, `listOrgUserIds`); `content` (`ContentReader`) also needs `contentTypeOf`, `listContentTitles`, `findBundleItems` and `listCommunitiesWithBundles`.
  - Assets
    - `AssetsServiceImpl`: new `content: () => ContentTypeReader` and `usage: () => AssetUsageReader[]` (each context that answers which files it uses).
  - Discussion
    - `PostServiceImpl`: `comments`, `subscriptions` and `mentions` are gone; `repo` is the `DiscussionRepository` and `uow` the `DiscussionUnitOfWork`.
    - `ChatServiceImpl`: `subscriptions` and `mentions` are gone; `repo` and `uow` as above.
    - `SubscriptionServiceImpl`: `repo` and `uow` as above.
    - `DiscussionServiceImpl`: `mentions` and `settings` are gone; new `profiles` (`AuthorProfileReader`, now `getOrgUserProfilesByIds`); `content` (`ActivityGetter`) also needs `getCourseSettings` and `listActivityOutline`.
    - `DigestServiceImpl`: `runs` → `repo` (`listDigestRuns`); `uow` is the `DiscussionUnitOfWork`.
    - `DiscussionItemTitles`: `comments` and `messages` → `repo` (`findComment`, `findMessage`).
  - Automations
    - `AutomationsServiceImpl`: `runsRepo` is gone (one `repo`).
    - `NotificationsServiceImpl`, `NotificationProcessor` and `NotificationDelivery`: `repo` picks the renamed `AutomationsRepository` methods.
  - Reporting
    - `AdminReportServiceImpl`: new `people` (`PeopleReader`: `getOrgUserProfilesByIds`, `listOrgUserIds`, `getOrgUsersByEmails`).
    - `MemberReportServiceImpl`: `people` also needs `getOrgUserProfilesByIds` and `listOrgUserIds`.
  - Mail
    - `MailerSources` needs `orgUser(orgId, orgUserId)`. `Mailer.send` takes `{ email, orgUserId }` as the recipient for mail to an org user, or an address for account mail.
    - `NotificationReads.emailOf` is gone.

  **Removed and changed exported types.**

  - Removed: `AuthorRecord`, `CommentWithContext`, `PostCommentReader`, the discussion `PostWriteScope`, `ChatWriteScope`, `SubscriptionWriteScope`, `DigestWriteScope`, `PostUnitOfWork`, `ChatUnitOfWork`, `SubscriptionUnitOfWork` and `DigestUnitOfWork` (use `DiscussionWriteScope` and `DiscussionUnitOfWork`), `CommunityReaders` (entitlements), `SpaceRowLock` (content), `NotificationSettingsRepository`, `DevicesRepository`, `RolesRepository`, `MembersRepository`, `NotificationsRepository` and `AutomationRunsRepository`.
  - `@headless-lms/core/reporting/events`: `EventAttendeeRow` is `{ orgUserId, source, grantedAt }` and `EventFaceRow` is `{ orgUserId }`; `attendeeFace` and `attendeeView` take the person (`OrgUserProfile`) as an argument after the row. New helpers: `peopleById`, `shownName`, `orgImageAssetId`.
  - `DirectoryRow` no longer has `userId`.

### Patch Changes

- Updated dependencies [[`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6), [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6), [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6)]:
  - @headless-lms/core@0.13.0
  - @headless-lms/adapter-db@0.9.0
  - @headless-lms/adapter-auth@0.6.1
  - @headless-lms/adapter-defaults@0.5.8

## 0.11.0

### Minor Changes

- [#45](https://github.com/mdwt/headless-lms/pull/45) [`ad97bb3`](https://github.com/mdwt/headless-lms/commit/ad97bb337be2f7c09c49f0888ca44fdaaeb62834) Thanks [@mdwt](https://github.com/mdwt)! - An organization's two hosts become apps. An app is a frontend the organization runs on a domain, with a name and a slug, serving courses, the community, or both. A domain belongs to one app across the installation, and an organization has at most one app that serves courses and one that serves the community. A new organization starts with no app; it creates one in the admin's Settings → Apps or with `POST /api/apps`.

  - `GET`, `POST /api/apps` and `PATCH`, `DELETE /api/apps/:appId` manage them, with the MCP tools `list_apps`, `create_app`, `update_app` and `delete_app`. Listing needs `organizations:read`, the rest `organizations:write`. The SDK has them as `Apps`.
  - Organizations owns apps: `OrgApps` in `@headless-lms/core/organizations` lists, creates, changes and deletes them, gives an organization's apps and the app and organization of a domain, and the container has it as `apps`. `OrganizationsRepository` gains `createApp`, `listApps`, `findAppByDomain`, `updateApp` and `deleteApp`.
  - `GET /api/app` tells a frontend which organization and app the domain of the request is, with no session and no key. It answers for the `Origin` header, or else the `Referer`, and is limited to 100 requests in 10 seconds per client IP address.
  - A session started on an app's domain is for that app's organization. A person with an open invite there gets a session with no organization, and anyone else is refused: a sign-in answers `401`. On an origin in `CLIENT_ORIGIN`, or with no origin, a person in exactly one organization gets a session for it, as before.
  - A request with a session from an app's domain is logged with the app's id, and is a `401` when the session is for another organization.
  - The session reads under `/api/auth` (`GET get-session`, `list-sessions` and `organization/*`) answer `401` too when the session is for another organization than the app's, and `POST organization/set-active` is a `403` there for any organization but the app's. `GET /api/organizations/invites/:token` is a `404` there for an invite to another organization, and `describeInvite` takes the app the request came from.
  - A sign-in link's session is decided by the address the link returns to; the page it was opened from counts only when it names none.
  - The sign-in link email is sent after the request is answered, like the password reset email.
  - Accepting an invite and resetting a password mark the person's email as verified, so a sign-in link opened later leaves their password in place. `SessionAdmin` gains `confirmEmail`, and identity's `sendPasswordChanged` becomes `passwordReset`, which takes the account's id.
  - The bundled sign-in and invite emails name the organization, and the brand only for an email sent outside one.
  - The student sign-in page tells a person with an invitation they have not accepted to open the link in their invitation email, instead of signing them in and out again.
  - With `AUTH_COOKIE_DOMAIN` set, a sign-in from a domain outside it gets a host-only cookie, so an organization's own domain works beside the shared one.
  - The admin app's address, the API's and every origin in `CLIENT_ORIGIN` are refused as an app's domain, under either scheme. A domain is a bare `http` or `https` origin: a path, a query, a username or password, a wildcard or a trailing dot is refused.
  - A refused app answers `409` with the reason as `error`: `domain_taken`, `domain_reserved`, `slug_taken`, `courses_taken` or `community_taken`.
  - `POST /api/organizations` and `POST /api/platform/organizations` generate the slug from the name when none is sent.
  - A password reset link and a sign-in link that return to an app's domain open at that domain under `/api`, so a sign-in link's cookie belongs to the domain the person lands on.
  - The password reset, password changed and sign-in link emails are sent with the organization and the app they were asked for on.
  - Email templates receive the organization (`id`, `name`, `slug`, `metadata`), its `courseApp` and `communityApp`, the `requestedApp` of a sign-in email, and the `recipient` (`email`, and the `id`, `firstName` and `lastName` of the person who has that address).
  - The event calendar file leaves the event page link out when no app serves the community.
  - An emailed invite for a role with no permissions is a `409` when it names no domain and the organization has no app that serves courses.
  - A session of a person who is no longer in its organization answers `401` on every organization route, where it answered `403`. The bundled student app signs that session out and shows the sign-in page.
  - The bundled student app's password reset and sign-in link pages name the organization in the tab title.
  - The admin's Settings → Apps lists, creates, changes and deletes apps. A refused save shows why on the field, and resending an invite or adding a student shows the API's reason when it is refused.
  - The API does not start when `ADMIN_APP_URL` or `BETTER_AUTH_URL` is not an `http` or `https` address.

  Breaking:

  - `PLATFORM_HOST` (`Config.platformHost`) is removed, and creating an organization no longer creates its first host. Create the organization's app with `POST /api/apps`.
  - `CLIENT_ORIGIN` no longer lists the student app's origin by default (`http://localhost:8001` only). Remove a frontend's origin from it before making that origin an app's domain.
  - `hosts` leaves the organization, platform and MCP organization payloads, and `PATCH /api/organizations` no longer takes it. Manage apps under `/api/apps`.
  - `createInvite` and `resendInvite` take `domain` in place of `host`, as do the MCP tools `invite_person` and `resend_invite`; `update_organization` loses `hosts`. A request that still sends `hosts` or `host` is answered as before, with the field ignored.
  - `OrganizationService.createOrganization` and `updateOrganization` no longer return `hosts`, `createOrganization` takes `{ name, slug? }`, and `PlatformOrganizationDetails` loses `hosts`.
  - The connected app routes move from `/api/access/apps` to `/api/access/connected-apps`; the `ApiKeys` port's `listApps` and `revokeApp` become `listConnectedApps` and `revokeConnectedApp`.
  - `TemplateContext.hosts` is replaced by `organization`, `courseApp`, `communityApp`, `requestedApp` and `recipient`. `Mailer` takes `MailerSources` in place of a hosts function, and `Mailer.send` takes the app id as its fifth argument.
  - `OrgHostSettings`, `OrgHostSettingsParams`, `OrgHostIndex` and `DrizzleOrgHostIndex` are removed, with the `Hosts` type and the `hostSchema` and `hostsSchema` schemas; `domainSchema` validates an app's domain. `OrganizationServiceParams` loses `hosts`, and `MemberReportServiceParams.hosts` is replaced by `apps`.
  - `OrganizationService` loses `isOrgHost`, `isHostOfPerson` and `getOrgUsersForUser`, and gains `appOfPerson`, `sessionOrganization`, `acceptsSession`, `acceptsSwitch` and `linkDomain`. `OrganizationServiceParams` takes `apps`, the `OrgApps`, and `IdentityServiceImpl` takes `sessions`. `UpdateOrganizationInput` loses `hosts`.
  - The sign-in adapter's `orgHosts` option (`OrgHosts`) is renamed `appDomains` (`AppDomains`), and its `hasFor` is replaced by `linkDomain`, which says whether a sign-in or reset link is sent and at which domain it is written.
  - The sign-in adapter's `beforeCreateSession`, `sendResetPassword`, `onPasswordReset` and `sendMagicLink` hooks receive the domains the request names (`{ domains }`) as their second argument.
  - Migration `0023_apps` creates the `apps` table and drops the two host indexes on `settings`. An organization created before it has no app until one is created.

### Patch Changes

- Updated dependencies [[`ad97bb3`](https://github.com/mdwt/headless-lms/commit/ad97bb337be2f7c09c49f0888ca44fdaaeb62834)]:
  - @headless-lms/core@0.12.0
  - @headless-lms/adapter-auth@0.6.0
  - @headless-lms/adapter-db@0.8.0
  - @headless-lms/adapter-defaults@0.5.7

## 0.10.0

### Minor Changes

- [#38](https://github.com/mdwt/headless-lms/pull/38) [`0a1d250`](https://github.com/mdwt/headless-lms/commit/0a1d250f710ac697f07d93b346350363f89316ed) Thanks [@mdwt](https://github.com/mdwt)! - People can sign in from a page on any organization's host. An origin that is one of an organization's `hosts` is trusted beside the origins in `CLIENT_ORIGIN`, and a change of hosts applies from the next request, without a restart. A password reset link or magic link that returns to an organization's host is sent only to a person who is active in that organization.

  The session cookie is host-only when `AUTH_COOKIE_DOMAIN` is unset: it carries no `Domain` and belongs to whichever host served the request, so the API can be served on each organization's own domain under `/api`. Set `AUTH_COOKIE_DOMAIN` to a parent domain (`.example.com`) to share the cookie across its subdomains.

  Breaking: with `AUTH_COOKIE_DOMAIN` unset the cookie no longer carries the API's host as its `Domain`, so it is no longer sent to subdomains of the API's host. `OrgHostSettings` takes an `index` (`OrgHostIndex`; `DrizzleOrgHostIndex` in the database adapter), and a migration adds two indexes on `settings`. `OrganizationService` gains `isOrgHost` and `isHostOfPerson`, and `CreateAuthOptions` takes an optional `orgHosts`.

### Patch Changes

- Updated dependencies [[`0a1d250`](https://github.com/mdwt/headless-lms/commit/0a1d250f710ac697f07d93b346350363f89316ed)]:
  - @headless-lms/core@0.11.0
  - @headless-lms/adapter-auth@0.5.0
  - @headless-lms/adapter-db@0.7.0
  - @headless-lms/adapter-defaults@0.5.6

## 0.9.0

### Minor Changes

- [#35](https://github.com/mdwt/headless-lms/pull/35) [`8a4f692`](https://github.com/mdwt/headless-lms/commit/8a4f69250aa9535954e5b724985169826b7b137e) Thanks [@mdwt](https://github.com/mdwt)! - An organization holds where its member apps are reached: a `courses` host and a `community` host, both always set. A new organization starts with one host for both, its slug as a subdomain of the new `PLATFORM_HOST` variable (`https://example.com` gives `https://acme.example.com`), The organization carries its `hosts` wherever it is returned, and `PATCH /api/organizations` takes `hosts` to replace them. Links in emails, member invites and event calendar files use the organization's hosts at the moment the link is written: communities, spaces, posts, chats and events link to `community`, courses, lessons and downloads to `courses`.

  `createInvite` and `resendInvite` take an optional `host`, the app the invite link opens; it must be one of the organization's hosts.

  Breaking: `STUDENT_PORTAL_URL` and `Config.studentPortalUrl` are removed; set `PLATFORM_HOST` (`Config.platformHost`) instead. The slug sent to `POST /api/organizations` must be lowercase letters, numbers and hyphens, at most 50 characters. `TemplateContext.studentPortalUrl` is replaced by `TemplateContext.hosts` (`{ courses, community }`, `null` for an email sent outside an organization), `Mailer.send` takes the organization id as its fourth argument in place of a context override, and `MemberReportServiceParams.studentPortalUrl` is replaced by `hosts`.

### Patch Changes

- Updated dependencies [[`b57078e`](https://github.com/mdwt/headless-lms/commit/b57078e0299aeee8f796f9170f6b9155720debb5), [`8a4f692`](https://github.com/mdwt/headless-lms/commit/8a4f69250aa9535954e5b724985169826b7b137e)]:
  - @headless-lms/core@0.10.0
  - @headless-lms/adapter-auth@0.4.5
  - @headless-lms/adapter-db@0.6.4
  - @headless-lms/adapter-defaults@0.5.5

## 0.8.0

### Minor Changes

- [#30](https://github.com/mdwt/headless-lms/pull/30) [`932f883`](https://github.com/mdwt/headless-lms/commit/932f883c8a287e349083d2849a5ccc20a007e141) Thanks [@mdwt](https://github.com/mdwt)! - A file link is signed when the read is made and expires `deliveryExpirySeconds` after, with no signing window. `ServerConfig.deliveryWindowSeconds` is `deliveryExpirySeconds` again, `AssetsServiceImpl` takes `downloadLinkExpirySeconds` instead of `linkWindowSeconds`, and `ObjectStorage.presignDownload` takes `expiresInSeconds` instead of `signedAt` and `expiresAt`.

### Patch Changes

- [#14](https://github.com/mdwt/headless-lms/pull/14) [`ce18ba3`](https://github.com/mdwt/headless-lms/commit/ce18ba386d73e06588253bc8e39c119898b403f2) Thanks [@mdwt](https://github.com/mdwt)! - Sign-in rate limits count each member separately behind a chain of proxies. The container config takes `trustedProxies` (the IPs or CIDR ranges of the proxies in front of the API) and `ipAddressHeaders` (the headers read for the client IP), and passes them to better-auth. A generated installation reads them from `AUTH_TRUSTED_PROXIES` and `AUTH_IP_ADDRESS_HEADERS`, comma-separated. Without them, every request that arrives with more than one address in `X-Forwarded-For` shares one rate limit.

- [#29](https://github.com/mdwt/headless-lms/pull/29) [`e6ea327`](https://github.com/mdwt/headless-lms/commit/e6ea327d00ed2d84411bbc882dbf51f3fed33f68) Thanks [@mdwt](https://github.com/mdwt)! - The entitlements list filters by every content type: `type=community` is accepted on `GET /api/entitlements` and the `list_access` MCP tool, next to `course`, `download` and `event`.

- [#27](https://github.com/mdwt/headless-lms/pull/27) [`41766f7`](https://github.com/mdwt/headless-lms/commit/41766f7e66c9614857855e832d05082d7b1bdea7) Thanks [@mdwt](https://github.com/mdwt)! - Creating an invite returns the invited person's `orgUserId`, so access and item roles can be given to them without looking the person up. `POST /api/organizations/invites` and the `invite_person` and `invite_student` MCP tools return it.

- [#31](https://github.com/mdwt/headless-lms/pull/31) [`c9a3c48`](https://github.com/mdwt/headless-lms/commit/c9a3c48a547aad25b57d5602da63fb2c35ba3d6a) Thanks [@mdwt](https://github.com/mdwt)! - The platform key finds an organization by its slug: `GET /api/platform/organizations?slug=`.

- [#25](https://github.com/mdwt/headless-lms/pull/25) [`eb3ab88`](https://github.com/mdwt/headless-lms/commit/eb3ab88e7e294d035640c5a7cd55edd3bbfeb24d) Thanks [@mdwt](https://github.com/mdwt)! - Granting an entitlement to someone who already holds it no longer emits `entitlement.created`, so the access granted email and push are not sent again. When the expiry is the same, nothing is written and no event is emitted. When the expiry is different, the grant gets the new expiry and `entitlement.updated` is emitted. Granting a revoked or expired grant again still emits `entitlement.created`.

- Updated dependencies [[`ce18ba3`](https://github.com/mdwt/headless-lms/commit/ce18ba386d73e06588253bc8e39c119898b403f2), [`e6ea327`](https://github.com/mdwt/headless-lms/commit/e6ea327d00ed2d84411bbc882dbf51f3fed33f68), [`41766f7`](https://github.com/mdwt/headless-lms/commit/41766f7e66c9614857855e832d05082d7b1bdea7), [`932f883`](https://github.com/mdwt/headless-lms/commit/932f883c8a287e349083d2849a5ccc20a007e141), [`c9a3c48`](https://github.com/mdwt/headless-lms/commit/c9a3c48a547aad25b57d5602da63fb2c35ba3d6a), [`eb3ab88`](https://github.com/mdwt/headless-lms/commit/eb3ab88e7e294d035640c5a7cd55edd3bbfeb24d), [`9f13ac2`](https://github.com/mdwt/headless-lms/commit/9f13ac23d37a814749be2599dd703f4b3260003e)]:
  - @headless-lms/adapter-auth@0.4.4
  - @headless-lms/core@0.9.0
  - @headless-lms/adapter-db@0.6.3
  - @headless-lms/adapter-defaults@0.5.4

## 0.7.0

### Minor Changes

- [#23](https://github.com/mdwt/headless-lms/pull/23) [`ca0f1da`](https://github.com/mdwt/headless-lms/commit/ca0f1da6ce3f92f2cfd0ec02d63df006f8dd0ac8) Thanks [@mdwt](https://github.com/mdwt)! - Files are served straight from storage. The read that returns a lesson, download, event, post, message, upload or library file now carries a signed storage link for each of its files, made after that read has checked access, instead of an API URL that redirected to one. A file costs no API request, and its link works from any host.

  Links are signed for a window: every read in the same window returns the same link, so browsers and caches keep the file, and the link expires at the end of the next window. `ServerConfig.deliveryExpirySeconds` is now `deliveryWindowSeconds` (`DELIVERY_URL_EXPIRY`, default six hours). Every signed file is served with `Cache-Control: public, max-age=31536000, immutable`.

  The redirect routes are gone: `getCourseThumbnail`, `getDownloadThumbnail`, `getCommunityThumbnail`, `getEventThumbnail`, `getSpaceImage`, `getActivityFile`, `getDownloadFile`, `getEventFile`, `getPostCover`, `getPostAsset`, `getMessageAttachment`, `getMemberUploadFile`, `getLibraryFile` and `downloadLibraryFile`. In core, `AssetFiles.signFile` is replaced by `fileLinks`, `FileUrls` builds public image URLs only and `createFileUrls` takes just the public URL builder, `AssetsServiceImpl` takes `linkWindowSeconds` instead of `downloadLinkExpirySeconds` and `fileUrls`, and the member report, post and chat services no longer have methods that sign a single file. A member of an unpublished community sees its images only with `communities:read`, as before.

  `ObjectStorage.presignDownload` takes `signedAt` and `expiresAt` instead of `expiresInSeconds`, and the S3 and MinIO adapters no longer take `downloadExpirySeconds`. The S3 adapter takes an optional `cloudFront` (`url`, `keyPairId`, `privateKey`) to sign links for a CloudFront distribution in front of the bucket; `publicBaseUrl` defaults to its url.

### Patch Changes

- Updated dependencies [[`ca0f1da`](https://github.com/mdwt/headless-lms/commit/ca0f1da6ce3f92f2cfd0ec02d63df006f8dd0ac8)]:
  - @headless-lms/core@0.8.0
  - @headless-lms/adapter-auth@0.4.3
  - @headless-lms/adapter-db@0.6.2
  - @headless-lms/adapter-defaults@0.5.3

## 0.6.2

### Patch Changes

- [#12](https://github.com/mdwt/headless-lms/pull/12) [`09803d1`](https://github.com/mdwt/headless-lms/commit/09803d113718799a421c6b0c4f5040cf5e5efdd1) Thanks [@mdwt](https://github.com/mdwt)! - The notification process runs apart from org automations. It has its own event bus subscriber, so a notification failure no longer fails the automations handler, and notifications no longer wait for automations to be dispatched. Notification deliveries have their own executor: `AutomationExecutor` no longer has `runDelivery`; an `AutomationEngine` takes a `DeliveryExecutor` through `registerDeliveries`, and `NotificationDelivery` implements it (`run` is now `runDelivery`). `AutomationsServiceImpl` no longer takes `delivery` or `processor`. `InMemoryEventBus` runs every handler even when one throws, then rejects with that error, or an `AggregateError` when several fail, so the outbox redelivers the event.

- Updated dependencies [[`09803d1`](https://github.com/mdwt/headless-lms/commit/09803d113718799a421c6b0c4f5040cf5e5efdd1)]:
  - @headless-lms/core@0.7.0
  - @headless-lms/adapter-defaults@0.5.2
  - @headless-lms/adapter-auth@0.4.2
  - @headless-lms/adapter-db@0.6.1

## 0.6.1

### Patch Changes

- [#10](https://github.com/mdwt/headless-lms/pull/10) [`55b841b`](https://github.com/mdwt/headless-lms/commit/55b841bd93e97806773b333595c953f516a284a6) Thanks [@mdwt](https://github.com/mdwt)! - An installation can supply its own event bus: `adapters.eventBus` takes an `EventBus`, or a factory given its logger, in place of the same-process `InMemoryEventBus`. The outbox relay publishes to it, the core subscribers are attached to it, and the container exposes it as `container.eventBus`. `EventBus`, `DomainEvent` and `EventDefinition` are exported from `@headless-lms/server`.

## 0.6.0

### Minor Changes

- [#8](https://github.com/mdwt/headless-lms/pull/8) [`5906dfa`](https://github.com/mdwt/headless-lms/commit/5906dfa2c2ff2f05a913f0e73ec5911af37b06c7) Thanks [@mdwt](https://github.com/mdwt)! - Only a signed-in person can create an API key. `POST /api/access/api-keys` answers 403 when the request is made with an API key or an app token. `EffectivePermissions` has `isToken()`, true for a caller that is a key or an app token.

- [`0f1c31c`](https://github.com/mdwt/headless-lms/commit/0f1c31c68cfa57059446b3ef5b7665f54d8f4f98) Thanks [@mdwt](https://github.com/mdwt)! - An organization carries `metadata`, key-value strings. `POST /api/platform/organizations` takes optional `metadata` (at most 50 keys, keys up to 40 characters, values up to 500), stores it with the organization and returns it on `organization`. The API key created with the organization is always named `Platform`.

  Breaking changes:

  - `POST /api/platform/organizations` no longer takes `keyName`.
  - `Organization` carries `metadata`, and `OrganizationsRepository` adds `setMetadata`.

- [`6924b0d`](https://github.com/mdwt/headless-lms/commit/6924b0d941ba149e3c7a8ee250e9e487ef8edf1e) Thanks [@mdwt](https://github.com/mdwt)! - A space has an optional cover, background and icon, each a ready image from the media library: `coverAssetId`, `backgroundAssetId` and `iconAssetId` on the space update, `null` to clear one, and `coverUrl`, `backgroundUrl` and `iconUrl` on the space. The images of a space in a published community are public; otherwise they are served through access-checked file links.

### Patch Changes

- Updated dependencies [[`5906dfa`](https://github.com/mdwt/headless-lms/commit/5906dfa2c2ff2f05a913f0e73ec5911af37b06c7), [`0f1c31c`](https://github.com/mdwt/headless-lms/commit/0f1c31c68cfa57059446b3ef5b7665f54d8f4f98), [`6924b0d`](https://github.com/mdwt/headless-lms/commit/6924b0d941ba149e3c7a8ee250e9e487ef8edf1e)]:
  - @headless-lms/core@0.6.0
  - @headless-lms/adapter-db@0.6.0
  - @headless-lms/adapter-auth@0.4.1
  - @headless-lms/adapter-defaults@0.5.1

## 0.5.0

### Minor Changes

- [`b1e591a`](https://github.com/mdwt/headless-lms/commit/b1e591aec98dd633713f55ee99f424853ea3bd41) Thanks [@mdwt](https://github.com/mdwt)! - API keys work on every route under `/api`, not only `/mcp`, sent in the `x-api-key` header or as `Authorization: Bearer <key>`. A request that carries a key is judged on the key alone and never falls back to a session cookie. A key carries one of the organization's roles and holds that role's current permissions, limited to its creator's; it can expire after 1 to 365 days, and every new key starts with `hlms_`. `GET /api/access/api-keys/roles` lists the roles a person can put on a key, and a role can't be deleted while a key carries it.

  A platform key, set with `PLATFORM_KEY` and `PLATFORM_ACCOUNT_EMAIL`, creates organizations and their API keys through `POST /api/platform/organizations` and `POST /api/platform/organizations/:orgId/api-keys`. The organizations are owned by a platform account that can't sign in.

  Breaking changes:

  - `POST /api/access/api-keys` takes `role` and an optional `expiresInDays` instead of `scopes`. A key's response carries `role` and `expiresAt` instead of `scopes`. Keys created with scopes no longer verify.
  - `OrganizationService.resolveCaller` and `actorFor` take a `CallerLimit` (`{ scopes }` or `{ roleKey }`) instead of a scope list, and `AccessGrant` carries `limit` instead of `scopes`.
  - The `ApiKeys` port returns stored keys with `roleKey` and `expiresAt`, takes `{ name, roleKey, expiresInDays }` on create, and adds `countWithRole`. `OrgAdmin` adds `createOrganizationFor`, and the new `Accounts` port creates the platform account.

- [`28b6239`](https://github.com/mdwt/headless-lms/commit/28b6239a2995088e33f877598e4fa116e54a49d3) Thanks [@mdwt](https://github.com/mdwt)! - Configurable roles and permissions. The fixed roles owner, admin, instructor, moderator and student are replaced by a permission list in code and roles as data: a deployment ships a default set (Owner, Admin, Instructor, Moderator, Member), and an org renames its roles or, through the API, changes them and adds its own. A role is given on the whole org or on one content item (a course or a community); a person's permissions on an item are their org role's plus the role given on that item. Every check is a permission check in a core service method, and nobody can grant a permission they don't hold.

  Breaking changes:

  - Wire: `role` is gone from org users, members, the member viewer, comment authors, directory entries and community members. Views carry `orgRole: { key, name }` and `isOwner`; people in a community carry `team` and `roleName`; the member viewer adds `permissions` and `orgPermissions`; the member community home adds `viewer.permissions`, `opensEverySpace`, `team` and `roleName`. Invites take a `roleKey`. `dmSettings.memberToStaff` and `staffToAnyone` become `memberToTeam` and `teamToAnyone`. `GET /api/access/scopes` becomes `GET /api/access/permissions` and `GET /api/access/permissions/list`. The session no longer carries `activeMemberRole`.
  - New operations for roles and people: list, add, change, reset and delete roles; give and take a role on the org or an item; transfer ownership; cancel and resend invites.
  - Events: `organization.role.created`, `.updated`, `.deleted`, `.assigned`, `.unassigned` and `organization.ownership.transferred` are new. `organization.user.*`, `organization.invite.*` and `organization.student.*` move to version 2 without `role`. Automation filters keyed on `role` no longer match; the "Role assigned" trigger filters on `roleKey`, `contentType` and `contentId`.
  - Notifications: `moderator.assigned` and the `youAreNowAModerator` email become `role.assigned` and `roleAssigned`; the `staff` reason becomes `moderator`. Review notifications go to holders of `communities:moderate` or `courses:moderate` on the item.
  - API keys and connected apps: scopes are permissions from the same list. A key's or token's effective permissions are its scopes intersected with its creator's current permissions. MCP tools take the permission of the core method they call. Webhooks need the read permission of every event they subscribe to.
  - `adapter-auth`: every org user who accepts gets a Better Auth membership whose `role` is `owner` or `participant` and never changes with their roles. The `ApiKeys` port is keyed on org and user ids. Better Auth's organization and API key endpoints that would bypass core are refused over HTTP.
  - `adapter-db`: migration `0017` adds `org_roles` and `role_assignments` and drops `org_users.role`. No data is carried over; development databases are recreated.

- [`4f7fde0`](https://github.com/mdwt/headless-lms/commit/4f7fde0636b5829c477f194334b90f2299576905) Thanks [@mdwt](https://github.com/mdwt)! - Events: a content type with a time, a time zone, a location (a venue with its address, a meeting link, or both), a recording, attached files and settings (`public` or `private`, a capacity, notifications on or off, and replay). Staff create, edit, publish, cancel and delete events through `/api/events` and the MCP event tools; members list, open and register through `/api/member/events`, and get a calendar file per event. Going to an event is a grant: registering, staff adding someone, an API client and the automations Grant access action all call `entitlements.grant`, which holds every event rule, takes a capacity lock and counts the attendees under it. Attendees are notified when they are added or removed, when the event moves or changes place, when it is canceled, and a day and an hour before it starts. The admin overview counts upcoming events, and each event has attendee and analytics reads.

  `entitlements.revoke` takes a person and a content id. `entitlements.ensureGrant` is removed: automations grant through `grant`, so granting again makes a revoked or expired grant active with the new expiry. The service sets a grant's `source` from the caller (`self`, `automation` or `manual`); `GrantEntitlementInput` no longer takes one.

  Domain events carry `metadata.actorId`, renamed from `actorOrgUserId`, and so do the request context and notifications (`actorId`, column `actor_id`).

  `ContainerConfig.databasePool` sizes the API's Postgres pool: `max`, `idleTimeoutMillis` and `connectionTimeoutMillis` (`DATABASE_POOL_MAX`, `DATABASE_POOL_IDLE_TIMEOUT_MS` and `DATABASE_POOL_CONNECTION_TIMEOUT_MS` in the API). Unset values keep pg's defaults.

  Breaking: `actorOrgUserId` is `actorId` in domain event metadata and notifications; `EntitlementsService.ensureGrant` and `EntitlementsRepository.insertIfAbsent` and `setExpiresAt` are removed; the entitlements `SpaceReader` port is `ContentReader`.

- [`779799d`](https://github.com/mdwt/headless-lms/commit/779799d9c21d703707b26003377bf4aa2075f7ff) Thanks [@mdwt](https://github.com/mdwt)! - `closeOnSignals(app)` closes the server on SIGTERM or SIGINT so its close hooks run: open chat streams get `closed { reason: 'shutdown' }`, the outbox relay drains, the automation engine stops and PubSub unlistens. A second signal, or a close that takes longer than 10 s, exits at once. The API entry point and the project template call it after `listen`. Before this, nothing closed the server on a signal, and the Hatchet worker's own signal handler exited the process as soon as the worker stopped. `adapter-workflow-hatchet` now starts its worker with `handleKill: false` and logs `hatchet worker stopped`.

- [`5364095`](https://github.com/mdwt/headless-lms/commit/536409507d9d4956027c323fca8fdc5d60f19276) Thanks [@mdwt](https://github.com/mdwt)! - Live chat: every chat change is delivered to the members' open streams on every API instance. A new `PubSub` port carries chat changes between instances; the chat hub on each instance pushes the current state to the streams connected to it over server-sent events. `GET /api/member/communities/:communityId/chats/events` (`streamMemberChatEvents`) streams `ChatLiveEvent`s; access is checked when the stream opens. New reads: one chat (`getMemberChat`), the direct chat with a person (`getMemberDirectChat`) and the unread total (`getMemberChatUnread`); `sendChatTyping` tells the chat you are typing. `listMemberChats` takes `requests`, `ChatListItem` carries the participants' profiles, and a send takes a `clientId` that makes a repeat send return the stored message.

  Marking a chat read, changing a reaction and muting a chat now emit domain events (`discussion.chat.read`, `discussion.message.reactions.changed`, `discussion.chat.muted`) with no public form; a read mark only moves forward. `adapter-db` adds `messages.client_id` with its unique index (migration `0018`).

  Breaking: `ServerConfig` requires `pubsubDatabaseUrl`. The container takes `adapters.pubsub` (a `PubSub` or a factory given the logger) and exposes `container.pubsub` and `container.chatHub`; without one the stream answers 503. The entry point starts both after `listen` and before the outbox relay, as the scaffolded `main.ts` now does.

- [`86a39a0`](https://github.com/mdwt/headless-lms/commit/86a39a04c887fddd787cb700bd40c2f9368907d6) Thanks [@mdwt](https://github.com/mdwt)! - `entitlements.setStatus`, `PATCH /api/entitlements/{id}` (`setEntitlementStatus`) and the `set_access_status` MCP tool are removed. `entitlements.revoke` takes a person and exactly one of a content id or a bundle id, and is served at `POST /api/entitlements/revoke` (`revokeEntitlement`) and by the `revoke_access` MCP tool. Granting again makes a revoked grant active, through `grant` and its event rules.

- [`96a06eb`](https://github.com/mdwt/headless-lms/commit/96a06eb1fd501da91f2324bedbb57ed3d3c4e866) Thanks [@mdwt](https://github.com/mdwt)! - Rich post bodies: the server reads a post's body through a `BodyParser` port, which returns its plain text, its mentions and the files it shows. The default `PlainBodyParser` (`@headless-lms/adapter-defaults/body`) reads the body as plain text; the container takes another through `adapters.bodyParser`. Notification and email excerpts use the parsed text.

  A body can show any file its author uploaded: a member upload takes any content type, and its kind (image, video, audio or document) follows the type. `PostView.assets` describes each file the body shows (its URL, kind, filename and size), and `GET /api/member/posts/:postId/assets/:assetId` (`getPostAsset`) serves it to whoever can read the post; a file a browser cannot show inline downloads under its filename. A body holds at most 20 files. A post no longer needs a topic in a space that defines topics. A refused upload names the size limit.

  Breaking: `ServerConfig` requires `memberFileMaxBytes`, the largest member upload that is not an image (`MEMBER_FILE_MAX_BYTES` in the scaffolded config, 100 MB by default).

- [`d4328b6`](https://github.com/mdwt/headless-lms/commit/d4328b6cb06836689c3522a62822d7bfff818f71) Thanks [@mdwt](https://github.com/mdwt)! - Action routes end in a verb. `/approval`, `/removal`, `/restoration`, `/flags/resolution`, `/acceptance`, `/refusal` and `/submission` are now `/approve`, `/remove`, `/restore`, `/flags/resolve`, `/accept`, `/refuse` and `/submit`. `POST /api/organizations/ownership` is `POST /api/organizations/transfer-ownership`. Registering for an event is `POST /api/member/events/{eventId}/register` and cancelling it is `POST /api/member/events/{eventId}/unregister`, replacing `POST` and `DELETE` on `/registration`. Operation ids and SDK function names are unchanged.

### Patch Changes

- [`2e99dd4`](https://github.com/mdwt/headless-lms/commit/2e99dd427b59ee7aed21572ebfc12b8039323998) Thanks [@mdwt](https://github.com/mdwt)! - `createDb` takes a logger and listens for errors on its pool. Before this, Postgres terminating an idle pooled connection (a restart, a failover, `pg_terminate_backend`) emitted an `error` event nobody handled, and the API process crashed. It now logs `database connection lost` and the pool replaces the connection; the container passes its logger as `db`.

- [`4149b56`](https://github.com/mdwt/headless-lms/commit/4149b561736d262dfeaff3b60d2d4e2815b75646) Thanks [@mdwt](https://github.com/mdwt)! - The chat event stream logs `event stream ended` at info when it ends, with how long it was open, how many events it carried and why it ended (`client`, `server`, `undrained` or `error`). Fastify's own `request completed` line is missing when the client is the one to disconnect.

- Updated dependencies [[`b1e591a`](https://github.com/mdwt/headless-lms/commit/b1e591aec98dd633713f55ee99f424853ea3bd41), [`28b6239`](https://github.com/mdwt/headless-lms/commit/28b6239a2995088e33f877598e4fa116e54a49d3), [`2e99dd4`](https://github.com/mdwt/headless-lms/commit/2e99dd427b59ee7aed21572ebfc12b8039323998), [`d902c10`](https://github.com/mdwt/headless-lms/commit/d902c1070ca1603a35ef0b525ba0c7899034abec), [`4f7fde0`](https://github.com/mdwt/headless-lms/commit/4f7fde0636b5829c477f194334b90f2299576905), [`5364095`](https://github.com/mdwt/headless-lms/commit/536409507d9d4956027c323fca8fdc5d60f19276), [`2a80581`](https://github.com/mdwt/headless-lms/commit/2a805817f266f5fd61b949f842622941b6262927), [`521a1c1`](https://github.com/mdwt/headless-lms/commit/521a1c11f2785dca67cb5c5b55a905ce4d3efcde), [`86a39a0`](https://github.com/mdwt/headless-lms/commit/86a39a04c887fddd787cb700bd40c2f9368907d6), [`96a06eb`](https://github.com/mdwt/headless-lms/commit/96a06eb1fd501da91f2324bedbb57ed3d3c4e866)]:
  - @headless-lms/core@0.5.0
  - @headless-lms/adapter-auth@0.4.0
  - @headless-lms/adapter-db@0.5.0
  - @headless-lms/adapter-defaults@0.5.0

## 0.4.0

### Minor Changes

- [`f9faa8f`](https://github.com/mdwt/headless-lms/commit/f9faa8fb287da9c3c8d8f50194155430d63e8516) Thanks [@mdwt](https://github.com/mdwt)! - Notification subsystem: notification types and recipient rules in code, community and org notification categories, member settings per category, channel and space, push devices, follows and mutes as subscriptions, mentions, reaction and edit events, debounced chat notifications, community digests on their own schedule, and a filtered notification list with unread counts. Timed product work (scheduled posts, grant expiry, digests, the upload sweep) runs as jobs on a new `Scheduler` port.

  Breaking: nothing is seeded for a new org or community, and the seeded automations, the `notify` action and the automation `source` are gone; `GET`/`PUT /api/member/notification-preferences`, the post follow routes and the chat mute routes are removed in favour of notification settings and subscriptions; a `workflows` adapter must implement `Scheduler` beside `AutomationEngine`. The scaffolded `main.ts` starts the outbox relay and the engine after `listen`.

### Patch Changes

- Updated dependencies [[`f9faa8f`](https://github.com/mdwt/headless-lms/commit/f9faa8fb287da9c3c8d8f50194155430d63e8516)]:
  - @headless-lms/core@0.4.0
  - @headless-lms/adapter-db@0.4.0
  - @headless-lms/adapter-defaults@0.4.0
  - @headless-lms/adapter-auth@0.3.1

## 0.3.0

### Minor Changes

- Communities with spaces, posts, chats, moderation and member profiles; an MCP server with OAuth sign-in, connected apps and scoped API keys; access-checked proxy URLs for every file; per-person notification preferences; one API error envelope and request limits; security hardening across automations, auth and webhooks. Breaking: an organization no longer edits a person's name or email.

### Patch Changes

- Updated dependencies []:
  - @headless-lms/core@0.3.0
  - @headless-lms/adapter-auth@0.3.0
  - @headless-lms/adapter-db@0.3.0
  - @headless-lms/adapter-defaults@0.3.0

## 0.2.0

### Minor Changes

- [`0ac4296`](https://github.com/mdwt/headless-lms/commit/0ac429661b55b308d60572445927036d398b522f) Thanks [@mdwt](https://github.com/mdwt)! - Bundles, webhook automations, course and student analytics, admin forgot-password, human-friendly automation trigger labels and self-signup externalId linking, plus API spec and content settings fixes.

### Patch Changes

- Updated dependencies [[`0ac4296`](https://github.com/mdwt/headless-lms/commit/0ac429661b55b308d60572445927036d398b522f)]:
  - @headless-lms/core@0.2.0
  - @headless-lms/adapter-auth@0.2.0
  - @headless-lms/adapter-db@0.2.0
  - @headless-lms/adapter-defaults@0.2.0

## 0.1.0

### Minor Changes

- 0f137b9: Initial public release

### Patch Changes

- Updated dependencies [0f137b9]
  - @headless-lms/core@0.1.0
  - @headless-lms/adapter-auth@0.1.0
  - @headless-lms/adapter-db@0.1.0
  - @headless-lms/adapter-defaults@0.1.0
