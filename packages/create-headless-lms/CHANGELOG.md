# create-headless-lms

## 0.5.1

### Patch Changes

- [#319](https://github.com/mdwt/headless-lms/pull/319) [`cb3ad95`](https://github.com/mdwt/headless-lms/commit/cb3ad95288b0488edf35cf54863fb4f3fb0a2320) Thanks [@mdwt](https://github.com/mdwt)! - New projects use RustFS as the bundled file storage instead of MinIO, whose image was removed from Docker Hub, so that `docker compose up -d` failed. The ports, the credentials and the variables in `.env` are the same, and `@headless-lms/adapter-storage-minio` works with both. The console is at `http://localhost:8007/rustfs/console/`.

  To move a project created earlier, stop it with `docker compose down`. In `docker-compose.yml`, replace the `minio` service with this one, and `miniodata:` under `volumes` with `rustfsdata:`:

  ```yaml
  rustfs:
    image: rustfs/rustfs:1.1.0
    environment:
      RUSTFS_ACCESS_KEY: minioadmin
      RUSTFS_SECRET_KEY: minioadmin
      RUSTFS_CORS_ALLOWED_ORIGINS: "*"
    ports:
      - "8006:9000"
      - "8007:9001"
    volumes:
      - rustfsdata:/data
  ```

  RustFS reads the files MinIO stored, but runs as user `10001`. To keep the uploads, copy the volume before you start RustFS. The volumes are named after the project, here `my-lms`:

  ```bash
  docker run --rm -v my-lms_miniodata:/from -v my-lms_rustfsdata:/to postgres:17 \
    sh -c 'cp -a /from/. /to/ && chown -R 10001:10001 /to'
  docker compose up -d
  ```

- [#318](https://github.com/mdwt/headless-lms/pull/318) [`7732b52`](https://github.com/mdwt/headless-lms/commit/7732b523de0d47a28adfac0a9c1b019d70afac05) Thanks [@mdwt](https://github.com/mdwt)! - Fix uploads and `pnpm typecheck` in new projects. `STORAGE_BUCKET` is now a valid bucket name for every project name, such as `my-lms` where it was `my_lms`, and `src/config.ts` sets the fields that `ContainerConfig` requires.

  In a project created earlier, change `STORAGE_BUCKET` in `.env` if it contains `_`, and add `deliveryExpirySeconds: parseDeliveryExpiry()`, `memberImageMaxBytes: parseMemberImageMaxBytes()` and `memberFileMaxBytes: parseMemberFileMaxBytes()` to the object that `loadContainerConfig` returns in `src/config.ts`.

## 0.5.0

### Minor Changes

- [#261](https://github.com/mdwt/headless-lms/pull/261) [`b93ddbe`](https://github.com/mdwt/headless-lms/commit/b93ddbea003201872142774a911e22b878ca9777) Thanks [@mdwt](https://github.com/mdwt)! - An installation can disable sign-up. It stays open unless you turn it off.

  - **`disableSignUp: true`** on the container configuration lets only a person with an open invite sign up, with the address the invite is for. Anyone else gets `403` with the code `SIGN_UP_BY_INVITATION`. The check is made when an account is created, so it covers every way to sign up. Accounts the server creates itself, such as the platform account, are not affected.
  - With it, `POST /api/organizations` answers `403` as well, and only the platform key creates organizations. `createOrganization` declares the `403` in the OpenAPI document and the SDK.
  - The API in the repository and a new project read it from `DISABLE_SIGN_UP`, `true` or `false`. In an existing project, add it to your own `src/config.ts`.
  - **`GET /api/installation`** (`Installation.getInstallation()` in the SDK) answers `{ signUpDisabled }`, with no session and no key, so a frontend knows whether to offer sign-up.
  - **Auth adapter:** `CreateAuthOptions` takes `disableSignUp`, and `hooks` takes `hasOpenInvite`, which is asked before an account is created for a request.

## 0.4.3

### Patch Changes

- [#238](https://github.com/mdwt/headless-lms/pull/238) [`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b) Thanks [@mdwt](https://github.com/mdwt)! - Pluggable video hosting: a `VideoHost` port, a storage host as the default, and one package per provider for Cloudflare Stream, Mux, Bunny Stream and AWS MediaConvert. Each has two entry points: `/server` is the video host for the API, and `/client` is the browser upload for a frontend. `@headless-lms/video-upload` holds the types every `/client` implements.

  What changed on the wire:

  - The upload ticket of `POST /api/assets` is a union on `protocol`: `put`, `chunked-put` or `tus`. Check `protocol === "put"` before reading `headers`.
  - `size` is required when registering a library video. `asFile` keeps a video as a plain file.
  - Asset reads and activity files carry `delivery` (`file` or `hls`).
  - Assets have two new statuses, `processing` and `failed`.
  - A progress report holds at most 100 items, and an item's `asset` at most 128 characters.
  - `POST /api/assets` answers 503 when the video host does not answer. Nothing is registered.
  - A pending library video's `size` is the size declared when it was registered, replaced by the video host's figure when the host reports one. It was 0 while pending.
  - A `ready` video whose link could not be signed has a null `url` and `downloadUrl`. A video whose host has no file to hand out has a null `downloadUrl`.
  - Adding a file to a download, or attaching one to an event, answers 409 when it is a video whose host has no file to save.
  - `getDownload`, `getEvent` and an activity's files leave out a library video whose link could not be signed. A download's and an event's files also leave out a video whose host has no file to hand out.

  What changed in the editor contract:

  - `uploadFile` rejects with an `UploadNotReadyError` when the host has the file, or was sent it, and it cannot be used yet. Its `code` is `upload_processing` or `upload_unconfirmed`. Show its `message` and where to find the file, and do not ask for the file again.
  - `AssetUrls` values are `{ url, delivery }`, no longer strings.
  - `UploadedEditorFile` has a required `delivery` (`file` or `hls`): what `uploadFile` and `pickAsset` resolve with must carry it.
  - The options of `uploadFile` have a required `kind`, and an optional `onStage` beside `onProgress`.

  What changed in a project `create-headless-lms` scaffolds:

  - `DELIVERY_URL_EXPIRY` must be an integer from 1 to 604800. Any other value stops startup, and the message names the variable.
  - `src/main.ts` calls `container.assets.auditVideoHosts()` before the server starts, and exits with code 1 when a configured video host fails its check.

  What changed for an installation with its own container or database adapter:

  - `AssetsServiceImpl` takes `hosts` (the video hosts), `activeHost` (the id of the one new library videos go to) and `scheduler`.
  - `createAssetLinks` takes a third argument, `{ hosts, logger? }`.
  - `ProgressServiceImpl` takes `scheduler`.
  - `OrganizationServiceImpl` takes `videos`, the assets service's `LibraryVideos`. Deleting an organization reads its library videos first and schedules the job `assets.videos.remove`, which removes them at their hosts.
  - `AssetsRepository` has thirteen new methods: `libraryVideos`, `hostCounts`, `markChecked`, `startProcessing`, `raisePercent`, `replaceKey`, `markVideoReady`, `markFailed`, `expireUpload`, `dueVideos`, `findByHostKey`, `videoUsageByOrg` and `insertUsageReport`. `delete` returns the deleted asset, or null, in place of a boolean.
  - `ProgressRepository` has three new methods: `findById`, `readMedia` and `saveMedia`.
  - The `Asset` type has six new required fields: `host`, `durationSeconds`, `failureReason`, `processingPercent`, `uploadExpiresAt` and `checkedAt`. A repository of your own must return them.
  - `PendingUpload` is a union on `protocol`. Only the `put` member has `method`.
  - `LibraryAssetReader.libraryAssetsFor` returns a required `downloadable` for each asset, and `LibraryAssetRef` has a required `downloadable`.
  - `AssetLinks` has three new required methods: `video`, `videoDownload` and `downloadableHosts`.
  - `AssetsService` has the new methods `libraryVideos`, `scheduleVideoRemoval`, `auditVideoHosts`, `removeVideos`, `refreshVideo`, `videoNotification`, `refreshDueVideos` and `reportVideoUsage`.
  - `ProgressService` has a new method, `flushVideo`.
  - `ContentQueryPorts`, the ports of `DrizzleContentQueries`, has a required `logger`.

  What changed in the Hatchet adapter:

  - Every job run through the job task has an execution timeout of 15 minutes. Before, the Hatchet SDK's default applied.

## 0.4.2

### Patch Changes

- [#47](https://github.com/mdwt/headless-lms/pull/47) [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6) Thanks [@mdwt](https://github.com/mdwt)! - Released alongside the new core, server, database adapter and SDK, so every package in a project can be upgraded to one consistent set.

## 0.4.1

### Patch Changes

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

## 0.4.0

### Minor Changes

- [#35](https://github.com/mdwt/headless-lms/pull/35) [`8a4f692`](https://github.com/mdwt/headless-lms/commit/8a4f69250aa9535954e5b724985169826b7b137e) Thanks [@mdwt](https://github.com/mdwt)! - An organization holds where its member apps are reached: a `courses` host and a `community` host, both always set. A new organization starts with one host for both, its slug as a subdomain of the new `PLATFORM_HOST` variable (`https://example.com` gives `https://acme.example.com`), The organization carries its `hosts` wherever it is returned, and `PATCH /api/organizations` takes `hosts` to replace them. Links in emails, member invites and event calendar files use the organization's hosts at the moment the link is written: communities, spaces, posts, chats and events link to `community`, courses, lessons and downloads to `courses`.

  `createInvite` and `resendInvite` take an optional `host`, the app the invite link opens; it must be one of the organization's hosts.

  Breaking: `STUDENT_PORTAL_URL` and `Config.studentPortalUrl` are removed; set `PLATFORM_HOST` (`Config.platformHost`) instead. The slug sent to `POST /api/organizations` must be lowercase letters, numbers and hyphens, at most 50 characters. `TemplateContext.studentPortalUrl` is replaced by `TemplateContext.hosts` (`{ courses, community }`, `null` for an email sent outside an organization), `Mailer.send` takes the organization id as its fourth argument in place of a context override, and `MemberReportServiceParams.studentPortalUrl` is replaced by `hosts`.

## 0.3.2

### Patch Changes

- [#14](https://github.com/mdwt/headless-lms/pull/14) [`ce18ba3`](https://github.com/mdwt/headless-lms/commit/ce18ba386d73e06588253bc8e39c119898b403f2) Thanks [@mdwt](https://github.com/mdwt)! - Sign-in rate limits count each member separately behind a chain of proxies. The container config takes `trustedProxies` (the IPs or CIDR ranges of the proxies in front of the API) and `ipAddressHeaders` (the headers read for the client IP), and passes them to better-auth. A generated installation reads them from `AUTH_TRUSTED_PROXIES` and `AUTH_IP_ADDRESS_HEADERS`, comma-separated. Without them, every request that arrives with more than one address in `X-Forwarded-For` shares one rate limit.

- [#30](https://github.com/mdwt/headless-lms/pull/30) [`932f883`](https://github.com/mdwt/headless-lms/commit/932f883c8a287e349083d2849a5ccc20a007e141) Thanks [@mdwt](https://github.com/mdwt)! - A file link is signed when the read is made and expires `deliveryExpirySeconds` after, with no signing window. `ServerConfig.deliveryWindowSeconds` is `deliveryExpirySeconds` again, `AssetsServiceImpl` takes `downloadLinkExpirySeconds` instead of `linkWindowSeconds`, and `ObjectStorage.presignDownload` takes `expiresInSeconds` instead of `signedAt` and `expiresAt`.

## 0.3.1

### Patch Changes

- [#23](https://github.com/mdwt/headless-lms/pull/23) [`ca0f1da`](https://github.com/mdwt/headless-lms/commit/ca0f1da6ce3f92f2cfd0ec02d63df006f8dd0ac8) Thanks [@mdwt](https://github.com/mdwt)! - Files are served straight from storage. The read that returns a lesson, download, event, post, message, upload or library file now carries a signed storage link for each of its files, made after that read has checked access, instead of an API URL that redirected to one. A file costs no API request, and its link works from any host.

  Links are signed for a window: every read in the same window returns the same link, so browsers and caches keep the file, and the link expires at the end of the next window. `ServerConfig.deliveryExpirySeconds` is now `deliveryWindowSeconds` (`DELIVERY_URL_EXPIRY`, default six hours). Every signed file is served with `Cache-Control: public, max-age=31536000, immutable`.

  The redirect routes are gone: `getCourseThumbnail`, `getDownloadThumbnail`, `getCommunityThumbnail`, `getEventThumbnail`, `getSpaceImage`, `getActivityFile`, `getDownloadFile`, `getEventFile`, `getPostCover`, `getPostAsset`, `getMessageAttachment`, `getMemberUploadFile`, `getLibraryFile` and `downloadLibraryFile`. In core, `AssetFiles.signFile` is replaced by `fileLinks`, `FileUrls` builds public image URLs only and `createFileUrls` takes just the public URL builder, `AssetsServiceImpl` takes `linkWindowSeconds` instead of `downloadLinkExpirySeconds` and `fileUrls`, and the member report, post and chat services no longer have methods that sign a single file. A member of an unpublished community sees its images only with `communities:read`, as before.

  `ObjectStorage.presignDownload` takes `signedAt` and `expiresAt` instead of `expiresInSeconds`, and the S3 and MinIO adapters no longer take `downloadExpirySeconds`. The S3 adapter takes an optional `cloudFront` (`url`, `keyPairId`, `privateKey`) to sign links for a CloudFront distribution in front of the bucket; `publicBaseUrl` defaults to its url.

## 0.3.0

### Minor Changes

- [`b1e591a`](https://github.com/mdwt/headless-lms/commit/b1e591aec98dd633713f55ee99f424853ea3bd41) Thanks [@mdwt](https://github.com/mdwt)! - API keys work on every route under `/api`, not only `/mcp`, sent in the `x-api-key` header or as `Authorization: Bearer <key>`. A request that carries a key is judged on the key alone and never falls back to a session cookie. A key carries one of the organization's roles and holds that role's current permissions, limited to its creator's; it can expire after 1 to 365 days, and every new key starts with `hlms_`. `GET /api/access/api-keys/roles` lists the roles a person can put on a key, and a role can't be deleted while a key carries it.

  A platform key, set with `PLATFORM_KEY` and `PLATFORM_ACCOUNT_EMAIL`, creates organizations and their API keys through `POST /api/platform/organizations` and `POST /api/platform/organizations/:orgId/api-keys`. The organizations are owned by a platform account that can't sign in.

  Breaking changes:

  - `POST /api/access/api-keys` takes `role` and an optional `expiresInDays` instead of `scopes`. A key's response carries `role` and `expiresAt` instead of `scopes`. Keys created with scopes no longer verify.
  - `OrganizationService.resolveCaller` and `actorFor` take a `CallerLimit` (`{ scopes }` or `{ roleKey }`) instead of a scope list, and `AccessGrant` carries `limit` instead of `scopes`.
  - The `ApiKeys` port returns stored keys with `roleKey` and `expiresAt`, takes `{ name, roleKey, expiresInDays }` on create, and adds `countWithRole`. `OrgAdmin` adds `createOrganizationFor`, and the new `Accounts` port creates the platform account.

- [`5364095`](https://github.com/mdwt/headless-lms/commit/536409507d9d4956027c323fca8fdc5d60f19276) Thanks [@mdwt](https://github.com/mdwt)! - Live chat: every chat change is delivered to the members' open streams on every API instance. A new `PubSub` port carries chat changes between instances; the chat hub on each instance pushes the current state to the streams connected to it over server-sent events. `GET /api/member/communities/:communityId/chats/events` (`streamMemberChatEvents`) streams `ChatLiveEvent`s; access is checked when the stream opens. New reads: one chat (`getMemberChat`), the direct chat with a person (`getMemberDirectChat`) and the unread total (`getMemberChatUnread`); `sendChatTyping` tells the chat you are typing. `listMemberChats` takes `requests`, `ChatListItem` carries the participants' profiles, and a send takes a `clientId` that makes a repeat send return the stored message.

  Marking a chat read, changing a reaction and muting a chat now emit domain events (`discussion.chat.read`, `discussion.message.reactions.changed`, `discussion.chat.muted`) with no public form; a read mark only moves forward. `adapter-db` adds `messages.client_id` with its unique index (migration `0018`).

  Breaking: `ServerConfig` requires `pubsubDatabaseUrl`. The container takes `adapters.pubsub` (a `PubSub` or a factory given the logger) and exposes `container.pubsub` and `container.chatHub`; without one the stream answers 503. The entry point starts both after `listen` and before the outbox relay, as the scaffolded `main.ts` now does.

- [`96a06eb`](https://github.com/mdwt/headless-lms/commit/96a06eb1fd501da91f2324bedbb57ed3d3c4e866) Thanks [@mdwt](https://github.com/mdwt)! - Rich post bodies: the server reads a post's body through a `BodyParser` port, which returns its plain text, its mentions and the files it shows. The default `PlainBodyParser` (`@headless-lms/adapter-defaults/body`) reads the body as plain text; the container takes another through `adapters.bodyParser`. Notification and email excerpts use the parsed text.

  A body can show any file its author uploaded: a member upload takes any content type, and its kind (image, video, audio or document) follows the type. `PostView.assets` describes each file the body shows (its URL, kind, filename and size), and `GET /api/member/posts/:postId/assets/:assetId` (`getPostAsset`) serves it to whoever can read the post; a file a browser cannot show inline downloads under its filename. A body holds at most 20 files. A post no longer needs a topic in a space that defines topics. A refused upload names the size limit.

  Breaking: `ServerConfig` requires `memberFileMaxBytes`, the largest member upload that is not an image (`MEMBER_FILE_MAX_BYTES` in the scaffolded config, 100 MB by default).

### Patch Changes

- [`779799d`](https://github.com/mdwt/headless-lms/commit/779799d9c21d703707b26003377bf4aa2075f7ff) Thanks [@mdwt](https://github.com/mdwt)! - `closeOnSignals(app)` closes the server on SIGTERM or SIGINT so its close hooks run: open chat streams get `closed { reason: 'shutdown' }`, the outbox relay drains, the automation engine stops and PubSub unlistens. A second signal, or a close that takes longer than 10 s, exits at once. The API entry point and the project template call it after `listen`. Before this, nothing closed the server on a signal, and the Hatchet worker's own signal handler exited the process as soon as the worker stopped. `adapter-workflow-hatchet` now starts its worker with `handleKill: false` and logs `hatchet worker stopped`.

## 0.2.0

### Minor Changes

- [`f9faa8f`](https://github.com/mdwt/headless-lms/commit/f9faa8fb287da9c3c8d8f50194155430d63e8516) Thanks [@mdwt](https://github.com/mdwt)! - Notification subsystem: notification types and recipient rules in code, community and org notification categories, member settings per category, channel and space, push devices, follows and mutes as subscriptions, mentions, reaction and edit events, debounced chat notifications, community digests on their own schedule, and a filtered notification list with unread counts. Timed product work (scheduled posts, grant expiry, digests, the upload sweep) runs as jobs on a new `Scheduler` port.

  Breaking: nothing is seeded for a new org or community, and the seeded automations, the `notify` action and the automation `source` are gone; `GET`/`PUT /api/member/notification-preferences`, the post follow routes and the chat mute routes are removed in favour of notification settings and subscriptions; a `workflows` adapter must implement `Scheduler` beside `AutomationEngine`. The scaffolded `main.ts` starts the outbox relay and the engine after `listen`.

## 0.1.2

### Patch Changes

- Communities with spaces, posts, chats, moderation and member profiles; an MCP server with OAuth sign-in, connected apps and scoped API keys; access-checked proxy URLs for every file; per-person notification preferences; one API error envelope and request limits; security hardening across automations, auth and webhooks. Breaking: an organization no longer edits a person's name or email.

## 0.1.1

### Patch Changes

- [`f66e702`](https://github.com/mdwt/headless-lms/commit/f66e70258c748f01b966201a697707591dd06cef) Thanks [@mdwt](https://github.com/mdwt)! - Resolve @headless-lms/* dependency versions from the npm registry at scaffold time. The template hardcoded ^0.0.0, which was never published, so pnpm install failed in every scaffolded project (and migrate with it).

## 0.1.0

### Minor Changes

- 0f137b9: Initial public release
