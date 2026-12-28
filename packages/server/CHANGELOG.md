# @headless-lms/server

## 0.24.0

### Minor Changes

- [#328](https://github.com/mdwt/headless-lms/pull/328) [`0f916e1`](https://github.com/mdwt/headless-lms/commit/0f916e1aea96e84728aa63e26aecc961a675f919) Thanks [@mdwt](https://github.com/mdwt)! - `GET /api/communities/{communityId}/members/{orgUserId}` (`getCommunityMember`) returns one member of a community: the row `listCommunityMembers` returns for that person, read with the same statement. Like the list, it is for members of the community; it answers 404 when the caller is not a member of the community and when the person is not a member of it. The MCP server has the same read as `get_community_member`. `EntitlementsQueries` has `getCommunityMember(communityId, orgUserId, scope)`, returning a `CommunityMemberDetail`.

- [#328](https://github.com/mdwt/headless-lms/pull/328) [`ee95bea`](https://github.com/mdwt/headless-lms/commit/ee95bea506f34e5b133bac0eb67044db0a408ef7) Thanks [@mdwt](https://github.com/mdwt)! - Each row of a course's learners, `listCourseLearners`, carries `contentId` and `bundleId` of the grant it shows, so a caller can revoke or reinstate that grant with `revokeEntitlement` and `grantEntitlement`. `contentId` is null when the grant is to a bundle that holds the course, and `bundleId` is null when it is to the course itself.

- [#328](https://github.com/mdwt/headless-lms/pull/328) [`a982582`](https://github.com/mdwt/headless-lms/commit/a9825825de7840ad249f64d857cd46b7f8e3f7a7) Thanks [@mdwt](https://github.com/mdwt)! - `GET /api/member/progress/summary` (`getMemberProgressSummary`) returns the caller's own course totals: `total`, the published courses an active grant opens to them, directly or through a bundle, and of those `notStarted`, `inProgress` and `completed`. Each figure matches the `total` of the course list filtered by that `progress` state.

### Patch Changes

- [#328](https://github.com/mdwt/headless-lms/pull/328) [`eed1bab`](https://github.com/mdwt/headless-lms/commit/eed1bab1ad7d02bd049014a2506ea8efbfda4bbc) Thanks [@mdwt](https://github.com/mdwt)! - A comment or an edit that holds only spaces is refused.

- [#328](https://github.com/mdwt/headless-lms/pull/328) [`74ad521`](https://github.com/mdwt/headless-lms/commit/74ad52187e1a0619b4ac16fdee5bc77effeb1c10) Thanks [@mdwt](https://github.com/mdwt)! - `communities:moderate` counts on the community's analytics and grants only for a member of the community, as it does on its other reads. A member holds `communities:read` on the community, or an active grant to it while it is published. A holder of `communities:moderate` who is not a member gets 404 from `getCommunityAnalytics`, from `listEntitlements` and `listEnrollmentSeries` with the community as `contentId`, and from `getEntitlement` for a grant to the community, as for a community that does not exist. A caller with `access:read` and `people:read` still lists every grant, and `analytics:read` still reads the organization's enrollment series. The description of `communities:moderate` in the permission catalog says it counts only for a member.

  **Core port:** `EntitlementsScope`, `EntitlementScope` and `EnrollmentSeriesScope` extend `CommunityScope`, `ItemPeopleReach` has no `community`, and `ReportingQueries.getCommunityAnalytics` takes a `CommunityScope`. An implementation of your own has to read the community reach from `communities`.

- Updated dependencies [[`eed1bab`](https://github.com/mdwt/headless-lms/commit/eed1bab1ad7d02bd049014a2506ea8efbfda4bbc), [`0f916e1`](https://github.com/mdwt/headless-lms/commit/0f916e1aea96e84728aa63e26aecc961a675f919), [`6a8fe2e`](https://github.com/mdwt/headless-lms/commit/6a8fe2eb3f68e84bea9cffc8ca47c3e9b857af48), [`ee95bea`](https://github.com/mdwt/headless-lms/commit/ee95bea506f34e5b133bac0eb67044db0a408ef7), [`93a725c`](https://github.com/mdwt/headless-lms/commit/93a725cf42361a564a00faba786172520a2d9c30), [`a982582`](https://github.com/mdwt/headless-lms/commit/a9825825de7840ad249f64d857cd46b7f8e3f7a7), [`74ad521`](https://github.com/mdwt/headless-lms/commit/74ad52187e1a0619b4ac16fdee5bc77effeb1c10), [`31fcea7`](https://github.com/mdwt/headless-lms/commit/31fcea754a5ebdb76d18be56f3695c24248a3a3d), [`afa9426`](https://github.com/mdwt/headless-lms/commit/afa9426026112685db9bf5283c53991ba223a75b), [`a79cf43`](https://github.com/mdwt/headless-lms/commit/a79cf433f93b51eff7198b5f3ebb8bba935cf949)]:
  - @headless-lms/core@0.28.0
  - @headless-lms/adapter-db@0.22.0
  - @headless-lms/adapter-defaults@0.7.0
  - @headless-lms/adapter-auth@0.8.3

## 0.23.2

### Patch Changes

- [#308](https://github.com/mdwt/headless-lms/pull/308) [`4b7aefc`](https://github.com/mdwt/headless-lms/commit/4b7aefc55efc2c2d59b12ae40da2313fde1001cd) Thanks [@mdwt](https://github.com/mdwt)! - Signing up no longer drops words from a person's name. A person who was invited and signs up with the name of the invite keeps the first and last name the invite gave them. Any other name is split after its first word, and everything that follows is the last name. Names that were cut before stay as they are.

- Updated dependencies [[`4b7aefc`](https://github.com/mdwt/headless-lms/commit/4b7aefc55efc2c2d59b12ae40da2313fde1001cd), [`25cd4a6`](https://github.com/mdwt/headless-lms/commit/25cd4a6b8dc896a2b44448854ddd6e5b1474506a), [`25cd4a6`](https://github.com/mdwt/headless-lms/commit/25cd4a6b8dc896a2b44448854ddd6e5b1474506a), [`4b7aefc`](https://github.com/mdwt/headless-lms/commit/4b7aefc55efc2c2d59b12ae40da2313fde1001cd), [`4b7aefc`](https://github.com/mdwt/headless-lms/commit/4b7aefc55efc2c2d59b12ae40da2313fde1001cd), [`25cd4a6`](https://github.com/mdwt/headless-lms/commit/25cd4a6b8dc896a2b44448854ddd6e5b1474506a)]:
  - @headless-lms/adapter-auth@0.8.2
  - @headless-lms/core@0.27.0
  - @headless-lms/adapter-db@0.21.0
  - @headless-lms/adapter-defaults@0.6.6

## 0.23.1

### Patch Changes

- [#307](https://github.com/mdwt/headless-lms/pull/307) [`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37) Thanks [@mdwt](https://github.com/mdwt)! - A person is told that they have access when they can open the item, and also when their access runs out.

  - **Drafts:** a grant to a draft course, download or community sends no notice. When the item goes from draft to published, everyone who holds an active grant that opens it is told: `access.granted` for a course or a download, `community.welcome` for a community. Nobody is told twice when an item is unpublished and published again. A bundle sends its notice only when it holds a published item that the community welcomes don't already cover.
  - **Access that runs out:** a grant for a course, a download, an event or a bundle that reaches its `expiresAt` now sends the same notice as one that is ended by hand: `access.revoked`, or `event.revoked` for an event. The push text of `access.revoked` is now "Access ended" and "Your access to {{contentTitle}} has ended".
  - **Core ports:** `ContentRepository` has `publishedAmong`, `markUnpublished` and `unpublishedAt`, and `AutomationsRepository` has `usersNotified`. An implementation of your own has to add them.

- Updated dependencies [[`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37), [`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37), [`4fb40a3`](https://github.com/mdwt/headless-lms/commit/4fb40a38e40875d878a9eedc3571050e4fd3ca37), [`855f0b4`](https://github.com/mdwt/headless-lms/commit/855f0b4dc7158b0172964f0e3d97c57d47658524)]:
  - @headless-lms/core@0.26.0
  - @headless-lms/adapter-db@0.20.0
  - @headless-lms/adapter-auth@0.8.1
  - @headless-lms/adapter-defaults@0.6.5

## 0.23.0

### Minor Changes

- [#261](https://github.com/mdwt/headless-lms/pull/261) [`b93ddbe`](https://github.com/mdwt/headless-lms/commit/b93ddbea003201872142774a911e22b878ca9777) Thanks [@mdwt](https://github.com/mdwt)! - An installation can disable sign-up. It stays open unless you turn it off.

  - **`disableSignUp: true`** on the container configuration lets only a person with an open invite sign up, with the address the invite is for. Anyone else gets `403` with the code `SIGN_UP_BY_INVITATION`. The check is made when an account is created, so it covers every way to sign up. Accounts the server creates itself, such as the platform account, are not affected.
  - With it, `POST /api/organizations` answers `403` as well, and only the platform key creates organizations. `createOrganization` declares the `403` in the OpenAPI document and the SDK.
  - The API in the repository and a new project read it from `DISABLE_SIGN_UP`, `true` or `false`. In an existing project, add it to your own `src/config.ts`.
  - **`GET /api/installation`** (`Installation.getInstallation()` in the SDK) answers `{ signUpDisabled }`, with no session and no key, so a frontend knows whether to offer sign-up.
  - **Auth adapter:** `CreateAuthOptions` takes `disableSignUp`, and `hooks` takes `hasOpenInvite`, which is asked before an account is created for a request.

- [#262](https://github.com/mdwt/headless-lms/pull/262) [`0891d59`](https://github.com/mdwt/headless-lms/commit/0891d5963e733509f2fe51f8d28c5a8e3e982de1) Thanks [@mdwt](https://github.com/mdwt)! - The member lists of a community and of a space no longer carry email addresses. Those who manage the members read them from two new lists.

  - **Removed:** `email` is gone from the rows of `listCommunityMembers` and `listSpaceMembers`, and from the placement that adding, inviting, approving, removing, requesting and accepting a space member return. `search` on both lists matches names only.
  - **New:** `GET /api/communities/{communityId}/members/contacts` (`listCommunityMemberContacts`) and `GET /api/spaces/{spaceId}/members/contacts` (`listSpaceMemberContacts`) take the same parameters and return the same rows with `email`, and their `search` matches it too. They require `communities:moderate` on the community, held by a member of it.
  - **What to change:** an app that shows or searches by the email of members calls the new list for a person who holds `communities:moderate`. For everyone else it shows `displayName`, which is null for a person who has no name. A holder of `people:read` can still read a person's email with `getPerson` and `listPeople`.
  - **MCP:** `list_community_members` and `list_space_members` follow, and `list_community_member_contacts` and `list_space_member_contacts` are new.
  - **Core port:** `EntitlementsQueries` has the two new queries. An implementation of your own has to add them.

### Patch Changes

- Updated dependencies [[`b93ddbe`](https://github.com/mdwt/headless-lms/commit/b93ddbea003201872142774a911e22b878ca9777), [`0891d59`](https://github.com/mdwt/headless-lms/commit/0891d5963e733509f2fe51f8d28c5a8e3e982de1)]:
  - @headless-lms/core@0.25.0
  - @headless-lms/adapter-auth@0.8.0
  - @headless-lms/adapter-db@0.19.0
  - @headless-lms/adapter-defaults@0.6.4

## 0.22.0

### Minor Changes

- [#259](https://github.com/mdwt/headless-lms/pull/259) [`79cda5c`](https://github.com/mdwt/headless-lms/commit/79cda5c5898257d2e2ca33c68bcd697152f84fab) Thanks [@mdwt](https://github.com/mdwt)! - A lesson can be saved while its video is still processing, and it plays the video once it is ready, with no second save.

  - **API:** `assetIds` on an activity takes a library video whose `status` is `processing`. A `pending` or `failed` video is still refused with `409`, and so is any other file that is not `ready`. Thumbnails, downloads, events and space images still take only `ready` files.
  - **Reads and SDK:** each of an activity's `files` has a `status`: `processing`, `ready` or `failed`. `url` and `delivery` are now nullable, and null unless the file is `ready`. A processing or failed video used to be left out of `files`, so a frontend of your own has to handle a file without a `url`.
  - **Editor contract:** `AssetLink` and `UploadedEditorFile` have an optional `status`, `percent` and `reason`, and a nullable `url` and `delivery`. A host can resolve `uploadFile` and `pickAsset` with a video that is still processing, and passes the editor a new `assetUrls` when the video moves on. An editor of your own has to show an asset without a `url`.
  - **Core ports:** `libraryAssetsFor` answers for every library file of the organization and gives each one's `status`, where it used to leave out files that are not `ready`.

- [#224](https://github.com/mdwt/headless-lms/pull/224) [`a691fb3`](https://github.com/mdwt/headless-lms/commit/a691fb33bad7e31ce81a2813e01e142a1ab7652d) Thanks [@mdwt](https://github.com/mdwt)! - A write answers `400` when its body has a field the route does not declare, where it used to drop the field and store the rest. The message names the field, such as `body: has an unknown field "hosts"`. The OpenAPI document marks every request body with `additionalProperties: false`.

### Patch Changes

- [#222](https://github.com/mdwt/headless-lms/pull/222) [`4944482`](https://github.com/mdwt/headless-lms/commit/494448211606ed555b57bfceb5c3e5446e070286) Thanks [@mdwt](https://github.com/mdwt)! - Editing a comment that is removed, restored or approved between the load and the write answers `409` and leaves the comment as the other write saved it, where the edit used to be stored and announced. The edit route declares the `409`.

- Updated dependencies [[`4944482`](https://github.com/mdwt/headless-lms/commit/494448211606ed555b57bfceb5c3e5446e070286), [`ac8a1ef`](https://github.com/mdwt/headless-lms/commit/ac8a1ef8abe9bd48ac9a52a69a061acf121488f8), [`ac1babf`](https://github.com/mdwt/headless-lms/commit/ac1babfde1ec48519df24600face0ba00af82f2f), [`79cda5c`](https://github.com/mdwt/headless-lms/commit/79cda5c5898257d2e2ca33c68bcd697152f84fab), [`ac8acb5`](https://github.com/mdwt/headless-lms/commit/ac8acb510faa916eee0617da9a801bf7e00c7702)]:
  - @headless-lms/core@0.24.0
  - @headless-lms/adapter-db@0.18.0
  - @headless-lms/adapter-auth@0.7.1
  - @headless-lms/adapter-defaults@0.6.3

## 0.21.1

### Patch Changes

- [#253](https://github.com/mdwt/headless-lms/pull/253) [`eba96ab`](https://github.com/mdwt/headless-lms/commit/eba96abd4b4506b8400db92a5bd224d6c4c44d61) Thanks [@mdwt](https://github.com/mdwt)! - A signed-in request makes two database reads before its own work, where it made six on an app's domain and four elsewhere. Nothing is cached: a sign-out, a removed person and a changed role apply on the next request, as before.

  - Better Auth's joins are on, so a session comes with its user in one query. `BetterAuth` and `createAuth` need a `db` with its `$client`, which `createDb` and Drizzle's own `drizzle()` return.
  - `OrganizationsRepository.callerFacts` takes the account id and the request's domain, and answers the person, the organization, their roles and the domain's app in one query.
  - Migration 0035 adds seven indexes to the auth tables: `user_id` on `ba_session`, `ba_account` and `ba_member`, `organization_id` on `ba_member` and `ba_invitation`, `email` on `ba_invitation`, and `identifier` on `ba_verification`.

- Updated dependencies [[`eba96ab`](https://github.com/mdwt/headless-lms/commit/eba96abd4b4506b8400db92a5bd224d6c4c44d61)]:
  - @headless-lms/core@0.23.0
  - @headless-lms/adapter-db@0.17.0
  - @headless-lms/adapter-auth@0.7.0
  - @headless-lms/adapter-defaults@0.6.2

## 0.21.0

### Minor Changes

- [#245](https://github.com/mdwt/headless-lms/pull/245) [`d0b6be2`](https://github.com/mdwt/headless-lms/commit/d0b6be2c33a148c8063c513619f74797ca484ff1) Thanks [@mdwt](https://github.com/mdwt)! - Cloudflare Workflows as an alternative to Hatchet for automations, webhook and notification deliveries, organizations' schedules and scheduled jobs. The new package `@headless-lms/adapter-workflow-cloudflare` has two entry points: `/server` is the engine for the API, and `/worker` is the Worker that runs on Cloudflare.

  - `AutomationEngine` has an optional method, `handleCallback`, for an engine that runs outside the API's process. `buildServer` adds `POST /api/automation-engine/callbacks` when the engine has it.
  - The repository's API picks the engine with `WORKFLOW_ADAPTER`: `hatchet`, the default, or `cloudflare`.

### Patch Changes

- Updated dependencies [[`d0b6be2`](https://github.com/mdwt/headless-lms/commit/d0b6be2c33a148c8063c513619f74797ca484ff1)]:
  - @headless-lms/core@0.22.0
  - @headless-lms/adapter-auth@0.6.14
  - @headless-lms/adapter-db@0.16.1
  - @headless-lms/adapter-defaults@0.6.1

## 0.20.0

### Minor Changes

- [#238](https://github.com/mdwt/headless-lms/pull/238) [`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b) Thanks [@mdwt](https://github.com/mdwt)! - `GET /api/assets` and the `list_assets` MCP tool take a `delivery` filter: `file` lists the files handed out as the file itself, `hls` the library videos on a video host. Combine `delivery=file` with `downloadable=true` to list what a lesson's file block can hold.

- [#243](https://github.com/mdwt/headless-lms/pull/243) [`8ba9324`](https://github.com/mdwt/headless-lms/commit/8ba9324691aa7f41531c2dc36b625c2c12834784) Thanks [@mdwt](https://github.com/mdwt)! - `POST /api/assets` takes at most 120 requests a minute from one member of an organization, and `POST /api/assets/:assetId/confirm` at most 300. Beyond that the API answers 429 with `Retry-After`. The counts are kept in the memory of each API process.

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

### Patch Changes

- Updated dependencies [[`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b), [`8ba9324`](https://github.com/mdwt/headless-lms/commit/8ba9324691aa7f41531c2dc36b625c2c12834784), [`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b), [`8ba9324`](https://github.com/mdwt/headless-lms/commit/8ba9324691aa7f41531c2dc36b625c2c12834784), [`8ba9324`](https://github.com/mdwt/headless-lms/commit/8ba9324691aa7f41531c2dc36b625c2c12834784)]:
  - @headless-lms/core@0.21.0
  - @headless-lms/adapter-db@0.16.0
  - @headless-lms/adapter-defaults@0.6.0
  - @headless-lms/adapter-auth@0.6.13

## 0.19.0

### Minor Changes

- [#233](https://github.com/mdwt/headless-lms/pull/233) [`ef98b4a`](https://github.com/mdwt/headless-lms/commit/ef98b4ae167d004f4d2851c455f85167ef489f1b) Thanks [@mdwt](https://github.com/mdwt)! - API contract changes that earlier patch releases made, and the fixes that follow them:

  - A `POST`, `PUT`, `PATCH` or `DELETE` that carries the session cookie, `/api/auth/*` included, answers `403` unless its `Origin`, or else its `Referer`, is an origin in `CLIENT_ORIGIN` or the domain of a registered app. A request with an API key is not checked. A server-side frontend that forwards the session cookie must send the visitor's domain as `Origin`. An `Origin` of `null` is refused rather than read from the `Referer`. ([#226](https://github.com/mdwt/headless-lms/pull/226))
  - The platform routes check the platform key before validating the request, so a request without it answers `401` even when its body or query is invalid. ([#226](https://github.com/mdwt/headless-lms/pull/226))
  - The session cookie cache is gone: every request reads the session from the database, so a sign-out or a change of organization applies from the next request. `get-session?disableCookieCache=true` is no longer needed after creating an organization or accepting an invite. ([#226](https://github.com/mdwt/headless-lms/pull/226))
  - Every list refuses a query parameter it does not declare with `400`, where it used to ignore it. ([#210](https://github.com/mdwt/headless-lms/pull/210))
  - Invalid writes answer `400` or `404` where they used to answer `500` or succeed: an unparsable or oversized webhook URL, a workflow name over 200 characters, a webhook description over 1000, a module title over 200, an organization name over 100, a grant whose `expiresAt` is in the past, and an upload whose stored type is not a single content type answer `400`; revoking a connected app you have no connection to answers `404`. A repeated content type on an upload is stored once. Creating a post no longer needs `topicId`, `coverAssetId` and `scheduledAt`. ([#227](https://github.com/mdwt/headless-lms/pull/227))
  - Approving a comment that is not awaiting review answers `409`, and the approve route now declares it. ([#227](https://github.com/mdwt/headless-lms/pull/227))
  - `GET /api/automations/{automationId}/runs` lists the runs of a deleted workflow or webhook, and answers `404` only when the organization has neither the automation nor any run of it. Since [#227](https://github.com/mdwt/headless-lms/pull/227) it answered `404` once the automation was deleted.
  - The module title limit applies to the MCP `create_module` and `update_module` tools as well as the HTTP routes, and the organization name limit now lives in the shared schema. A library upload refused at finalize is removed along with its pending asset, so the client asks for a new upload.
  - Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `X-Frame-Options: DENY`. ([#226](https://github.com/mdwt/headless-lms/pull/226))

### Patch Changes

- Updated dependencies [[`ef98b4a`](https://github.com/mdwt/headless-lms/commit/ef98b4ae167d004f4d2851c455f85167ef489f1b), [`ef98b4a`](https://github.com/mdwt/headless-lms/commit/ef98b4ae167d004f4d2851c455f85167ef489f1b)]:
  - @headless-lms/core@0.20.2
  - @headless-lms/adapter-db@0.15.3
  - @headless-lms/adapter-defaults@0.5.19
  - @headless-lms/adapter-auth@0.6.12

## 0.18.2

### Patch Changes

- [#210](https://github.com/mdwt/headless-lms/pull/210) [`61a69ff`](https://github.com/mdwt/headless-lms/commit/61a69ff3e9373e9fbb61391d937d0e32a9ef09b3) Thanks [@mdwt](https://github.com/mdwt)! - Every list built on `ListQuery` refuses a query parameter it does not declare. Courses, content, bundles, downloads, events, communities and comments were still stripping unknown parameters, so a typo such as `stauts` was ignored. `z.coerce.number()` is rejected by lint; `queryNumber()` is what reads `page`, `pageSize` and `days`, and it refuses a boolean.

- Updated dependencies [[`7ad4b1b`](https://github.com/mdwt/headless-lms/commit/7ad4b1bd561421bd2d56a56713c46d9a759a00fb), [`41737ea`](https://github.com/mdwt/headless-lms/commit/41737ea0f1ee5b1b40665e3385f2f74b31fa1325)]:
  - @headless-lms/adapter-db@0.15.2
  - @headless-lms/core@0.20.1
  - @headless-lms/adapter-auth@0.6.11
  - @headless-lms/adapter-defaults@0.5.18

## 0.18.1

### Patch Changes

- Updated dependencies [[`dde01d7`](https://github.com/mdwt/headless-lms/commit/dde01d7ffceefefd4585fe54f64e32e0b2401150)]:
  - @headless-lms/adapter-db@0.15.1
  - @headless-lms/adapter-auth@0.6.10
  - @headless-lms/adapter-defaults@0.5.17

## 0.18.0

### Minor Changes

- [#204](https://github.com/mdwt/headless-lms/pull/204) [`c27db33`](https://github.com/mdwt/headless-lms/commit/c27db3337a4c41d559b29b531f184e32604b09e6) Thanks [@mdwt](https://github.com/mdwt)! - A lesson can be moved to another module of the same course at a chosen position with `POST /api/activities/{activityId}/move`. It keeps its id, content, comments and learners' progress, and both modules are numbered again without gaps.

### Patch Changes

- Updated dependencies [[`c27db33`](https://github.com/mdwt/headless-lms/commit/c27db3337a4c41d559b29b531f184e32604b09e6)]:
  - @headless-lms/core@0.20.0
  - @headless-lms/adapter-db@0.15.0
  - @headless-lms/adapter-auth@0.6.9
  - @headless-lms/adapter-defaults@0.5.16

## 0.17.0

### Minor Changes

- [#197](https://github.com/mdwt/headless-lms/pull/197) [`5954a1f`](https://github.com/mdwt/headless-lms/commit/5954a1f8fbc7d3be514eee10c3febca30f122216) Thanks [@mdwt](https://github.com/mdwt)! - Comment lists and the comment detail no longer carry the author's email. Only the moderation comment list returns `authorEmail`.

- [#201](https://github.com/mdwt/headless-lms/pull/201) [`30ae624`](https://github.com/mdwt/headless-lms/commit/30ae624529bb0429c5c3809f20c9dfd75c88433f) Thanks [@mdwt](https://github.com/mdwt)! - A comment now carries `editedAt`: the time its author last changed the text, or null when it was never edited. Editing a comment with the same text leaves it null. Comment reads, the `editComment` response and the `discussion.comment.*` events return it. Adds a nullable `edited_at` column to `comments`.

- [#202](https://github.com/mdwt/headless-lms/pull/202) [`ca38bde`](https://github.com/mdwt/headless-lms/commit/ca38bded9ff622cfc084c6f17d0a46ddca7455bf) Thanks [@mdwt](https://github.com/mdwt)! - An invited person is shown in the organization by the first and last name given on their invite, before they accept: in the people list and search, on learners, members, attendees and comment authors. Only the invite's name is shown, never a name the person set on an existing account. Resending an invite keeps its name, and a new invite with a name replaces it. Once the person is active, their own profile name applies. Adds the nullable `first_name` and `last_name` columns to `invites` (migration `0031_invite_name`).

### Patch Changes

- [#196](https://github.com/mdwt/headless-lms/pull/196) [`4fe6e84`](https://github.com/mdwt/headless-lms/commit/4fe6e84d0fc13c17240ed78171b094b0fc2c1c4a) Thanks [@mdwt](https://github.com/mdwt)! - MCP tools are named after the REST operation they call: update_module, update_bundle, add/rename/reorder/remove_download_asset(s), add/rename/reorder/remove_event_asset(s), list_entitlements, grant_entitlement, revoke_entitlement, list_enrollment_series, create_invite and resolve_comment/post/message_flags. The old names are gone.

- Updated dependencies [[`5954a1f`](https://github.com/mdwt/headless-lms/commit/5954a1f8fbc7d3be514eee10c3febca30f122216), [`30ae624`](https://github.com/mdwt/headless-lms/commit/30ae624529bb0429c5c3809f20c9dfd75c88433f), [`d37b3a4`](https://github.com/mdwt/headless-lms/commit/d37b3a48d250c5bfc85f5d268d23f18ef64b3e1f), [`ca38bde`](https://github.com/mdwt/headless-lms/commit/ca38bded9ff622cfc084c6f17d0a46ddca7455bf)]:
  - @headless-lms/core@0.19.0
  - @headless-lms/adapter-db@0.14.0
  - @headless-lms/adapter-auth@0.6.8
  - @headless-lms/adapter-defaults@0.5.15

## 0.16.1

### Patch Changes

- [#192](https://github.com/mdwt/headless-lms/pull/192) [`b396c28`](https://github.com/mdwt/headless-lms/commit/b396c28a637cb5a8c744c109c16fbe57eb8a6ecb) Thanks [@mdwt](https://github.com/mdwt)! - `platformAccount.lastName` is optional and can be null when the platform account is a business with a single name; it is then shown by its first name alone wherever a person is named, and responses return `lastName: null`. `GET /api/platform/organizations?slug=` returns `platformAccount: null` for an organization created before `platformAccount` was recorded, where it used to fail, and the platform account shows under its own name there.

- Updated dependencies [[`b396c28`](https://github.com/mdwt/headless-lms/commit/b396c28a637cb5a8c744c109c16fbe57eb8a6ecb)]:
  - @headless-lms/core@0.18.1
  - @headless-lms/adapter-db@0.13.1
  - @headless-lms/adapter-auth@0.6.7
  - @headless-lms/adapter-defaults@0.5.14

## 0.16.0

### Minor Changes

- [#190](https://github.com/mdwt/headless-lms/pull/190) [`e933c7d`](https://github.com/mdwt/headless-lms/commit/e933c7d35de0a7603e0e593722fff1d8fbfda43a) Thanks [@mdwt](https://github.com/mdwt)! - Creating an organization with the platform key takes `platformAccount`: the first name, last name and email the platform account has in that organization. Inside the organization the platform account is shown by that name wherever a person is named, such as the people list, post and comment authors, chats, notifications and emails, and its emails about the organization go to that address. `PATCH /api/platform/organizations/{orgId}` changes it. `notificationEmail` is removed.

### Patch Changes

- Updated dependencies [[`e933c7d`](https://github.com/mdwt/headless-lms/commit/e933c7d35de0a7603e0e593722fff1d8fbfda43a)]:
  - @headless-lms/core@0.18.0
  - @headless-lms/adapter-db@0.13.0
  - @headless-lms/adapter-auth@0.6.6
  - @headless-lms/adapter-defaults@0.5.13

## 0.15.0

### Minor Changes

- [#184](https://github.com/mdwt/headless-lms/pull/184) [`c0fde74`](https://github.com/mdwt/headless-lms/commit/c0fde74e622c7c4b8830680f13f9c5b6aeaec8c3) Thanks [@mdwt](https://github.com/mdwt)! - The recipient of a message request can decline it with `POST /api/chats/{chatId}/decline` (`declineChat`, `ChatService.decline`). The pending direct chat becomes `closed` and `discussion.chat.updated` is emitted. Nobody can send in a closed chat, so the sender cannot send that person another request in that community; `startDirectChat` returns the closed chat.

- [#186](https://github.com/mdwt/headless-lms/pull/186) [`f627319`](https://github.com/mdwt/headless-lms/commit/f627319f8e7c58064896d716bf8ce09cc06c53ff) Thanks [@mdwt](https://github.com/mdwt)! - Refusing to delete a file that is in use now says where it is used, for example `This file is used as the thumbnail of the course "Intro to Sales" and as a file in the lesson "Week 1", so it can't be deleted.` `GET /api/assets/:assetId/uses` (`listAssetUses`) lists where a library file is used in content: the kind of use and the item's id and title, for a course, download, community, event, space or lesson.

### Patch Changes

- Updated dependencies [[`c0fde74`](https://github.com/mdwt/headless-lms/commit/c0fde74e622c7c4b8830680f13f9c5b6aeaec8c3), [`f627319`](https://github.com/mdwt/headless-lms/commit/f627319f8e7c58064896d716bf8ce09cc06c53ff), [`957ae83`](https://github.com/mdwt/headless-lms/commit/957ae83fa3980ac2308d2033b61ddfef33ba306d), [`09a3a60`](https://github.com/mdwt/headless-lms/commit/09a3a600ec8bfd63bb6e1f89d171275b363ecb48), [`9dc8077`](https://github.com/mdwt/headless-lms/commit/9dc8077df7f536c06db824ac928bfa0da3742662), [`2421963`](https://github.com/mdwt/headless-lms/commit/24219630f824fb1916fb2168a3c6cc1d92cdbb32)]:
  - @headless-lms/core@0.17.0
  - @headless-lms/adapter-db@0.12.0
  - @headless-lms/adapter-auth@0.6.5
  - @headless-lms/adapter-defaults@0.5.12

## 0.14.0

### Minor Changes

- [#179](https://github.com/mdwt/headless-lms/pull/179) [`26796f2`](https://github.com/mdwt/headless-lms/commit/26796f2192c07bc484ea22ef6edfb5ffc3fa0c43) Thanks [@mdwt](https://github.com/mdwt)! - A chat message needs text or at least one attachment, so a message of only photos is accepted, a message request included. Its `body` is empty; `deletedAt` tells it apart from a deleted message. `startDirectChat` sends a message of only the attachments when `body` is null or empty and `assetIds` is not empty. An edit may clear the text of a message that has attachments. Notifications, emails and pushes about a message with no text say "sent a photo" where the sender leads, as in a new message or a message request, and "a photo" where the message is named, as in a reaction or the notifications list.

- [#172](https://github.com/mdwt/headless-lms/pull/172) [`21ed28e`](https://github.com/mdwt/headless-lms/commit/21ed28e6d3a4851016cda1638143177ddb085f99) Thanks [@mdwt](https://github.com/mdwt)! - An organization created with the platform key can have a notification email. Email notifications to the platform account about that organization, such as a post awaiting review or a flagged message, go to that address. Without one, the platform account gets them in the app only.

  `POST /api/platform/organizations` takes an optional `notificationEmail`, and `PATCH /api/platform/organizations/{orgId}` sets or clears it. Both platform organization responses carry `notificationEmail`. `OrganizationService` gains `updatePlatformOrganization` and `notificationEmailOf`, which the email channel uses to address each notification.

### Patch Changes

- [#175](https://github.com/mdwt/headless-lms/pull/175) [`c3f8f57`](https://github.com/mdwt/headless-lms/commit/c3f8f57ab8aa04ef0c1c97ac6dd81f36036b5c1b) Thanks [@mdwt](https://github.com/mdwt)! - Searching comments also matches the author's first name, last name, full name and display name, not their email. Authors who are not active have no name to match, as everywhere else.

- [#176](https://github.com/mdwt/headless-lms/pull/176) [`47ea1c6`](https://github.com/mdwt/headless-lms/commit/47ea1c67df0ee0be0cdc6edd76a370ca03c85ee7) Thanks [@mdwt](https://github.com/mdwt)! - An author can delete their own draft or scheduled post through the remove endpoint. It is deleted for good, its scheduled publish is cancelled, no event is emitted and the endpoint answers 204. Removing a published or pending post is unchanged.

- [#178](https://github.com/mdwt/headless-lms/pull/178) [`0d5af3e`](https://github.com/mdwt/headless-lms/commit/0d5af3e1763cae74a44dc9fe9bd8e38a9b7d899c) Thanks [@mdwt](https://github.com/mdwt)! - Sorting people by `joinedAt` puts invited people after everyone else in both directions, ordered among themselves by when they were invited in the same direction. Invited people without a pending invite come last.

- [#180](https://github.com/mdwt/headless-lms/pull/180) [`278c254`](https://github.com/mdwt/headless-lms/commit/278c254aa85a7b5ccd2c84d689e14d967ec874af) Thanks [@mdwt](https://github.com/mdwt)! - Acting on what a notification is about marks it read: accepting a message request marks the request read, accepting a space invitation marks the invitation read, and reading a chat marks its message notifications read up to the message read. Each raises `automation.notifications.read`. `discussion.chat.updated` carries `metadata.previousStatus: 'pending'` when a request is accepted.

- [#182](https://github.com/mdwt/headless-lms/pull/182) [`46fc02c`](https://github.com/mdwt/headless-lms/commit/46fc02c7d7952f0fb90c4dba5ebfb344074702c1) Thanks [@mdwt](https://github.com/mdwt)! - A member can report a post, comment or message again once their earlier report was resolved. The new report is kept as its own flag, emits the usual reported event and puts the item back in the moderation queue. A second report while the first is still open changes nothing.

- Updated dependencies [[`c3f8f57`](https://github.com/mdwt/headless-lms/commit/c3f8f57ab8aa04ef0c1c97ac6dd81f36036b5c1b), [`47ea1c6`](https://github.com/mdwt/headless-lms/commit/47ea1c67df0ee0be0cdc6edd76a370ca03c85ee7), [`0d5af3e`](https://github.com/mdwt/headless-lms/commit/0d5af3e1763cae74a44dc9fe9bd8e38a9b7d899c), [`278c254`](https://github.com/mdwt/headless-lms/commit/278c254aa85a7b5ccd2c84d689e14d967ec874af), [`26796f2`](https://github.com/mdwt/headless-lms/commit/26796f2192c07bc484ea22ef6edfb5ffc3fa0c43), [`21ed28e`](https://github.com/mdwt/headless-lms/commit/21ed28e6d3a4851016cda1638143177ddb085f99), [`a817535`](https://github.com/mdwt/headless-lms/commit/a817535e474fd81abca06a9ed96541c76ea762da), [`46fc02c`](https://github.com/mdwt/headless-lms/commit/46fc02c7d7952f0fb90c4dba5ebfb344074702c1)]:
  - @headless-lms/adapter-db@0.11.0
  - @headless-lms/core@0.16.0
  - @headless-lms/adapter-auth@0.6.4
  - @headless-lms/adapter-defaults@0.5.11

## 0.13.1

### Patch Changes

- Updated dependencies [[`7a4af5c`](https://github.com/mdwt/headless-lms/commit/7a4af5c8f7d59376d692a12f38916d333be24075)]:
  - @headless-lms/core@0.15.0
  - @headless-lms/adapter-auth@0.6.3
  - @headless-lms/adapter-db@0.10.1
  - @headless-lms/adapter-defaults@0.5.10

## 0.13.0

### Minor Changes

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`fff613b`](https://github.com/mdwt/headless-lms/commit/fff613b56478b22a065eda1547a1f4a5377461d9) Thanks [@mdwt](https://github.com/mdwt)! - `createActivity` (`POST /api/modules/{moduleId}/activities`) takes `settings` as a JSON object or null, as `updateActivity` does; a string, number or array answers 400. Such a value was stored as the whole settings, leaving the activity without a title or publish flag.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Removing a person and deleting an organization now succeed, and more commands save their events with their writes.

  - **Removing a person** (`removePerson`) no longer answers 409 for a person who wrote posts, comments or messages. Their posts, comments and messages stay with a null author, and who removed a post or comment, or started or locked a chat, is set to null. Their progress, grants, reactions, flags, follows, chat places, notifications, notification settings and devices in the organization are deleted. Their pending invite is canceled in the same transaction and `organization.invite.canceled` is emitted.
  - **Null authors**: the `orgUserId` and `author` of a post, the `author` of a comment, the `orgUserId` and `sender` of a message, the chat list's `lastMessage.orgUserId` and the `author` of each flagged item in `listFlags` are nullable: null when the person was removed from the organization. The `orgUserId` of the `discussion.post.*`, `discussion.comment.*` and `discussion.message.*` event rows is nullable for the same reason.
  - **Deleting an organization** deletes every row of it in every table; `organization.deleted` stands for all of them. A profile photo that was one of its files is cleared.
  - **Migration** `0029_cascade_foreign_keys`: every `org_id` key to `organizations` cascades; `progress_records.org_user_id` cascades; `posts.org_user_id`, `comments.org_user_id` and `messages.org_user_id` are nullable and set only the author to null; `user_profiles (image_asset_org_id, image_asset_id)` sets the photo to null.
  - **Events**, each saved in the same transaction as its write:
    - `organization.invite.updated` (`resendInvite`): the invite with its new expiry and inviter.
    - `organization.app.created`, `organization.app.updated`, `organization.app.deleted` (`createApp`, `updateApp`, `deleteApp`): the app.
    - `organization.updated` also follows the platform storing an organization's metadata.
    - `content.event.asset.added`, `content.event.asset.removed`, `content.event.asset.renamed`, `content.event.assets.reordered` (`addEventAsset`, `removeEventAsset`, `renameEventAsset`, `reorderEventAssets`): `eventId` and the event's files in order.
    - `discussion.post.flags.resolved` and `discussion.comment.flags.resolved` (`resolvePostFlags`, `resolveCommentFlags`, and removing a post or comment someone else wrote): the post or comment, where it is, the resolution, who resolved them and when.
    - `discussion.message.flags.resolved` (`resolveMessageFlags`): `messageId`, `chatId`, `communityId`, `resolution`, `resolvedBy`, `resolvedAt`; an automation trigger and webhook event.
    - `discussion.member.blocked` and `discussion.member.unblocked` (`blockMember`, `unblockMember`): `communityId`, `orgUserId`, `blockedOrgUserId`; no public form. `resolveMessageFlags`, `blockMember` and `unblockMember` write inside the unit of work and emit their event when something changed.
    - `identity.profile.updated` (`updateMemberProfile`): the profile; its public form leaves out the photo and the custom fields.
    - `identity.notification_settings.updated`, `identity.device.registered`, `identity.devices.removed`: a person's own state, with no public form.
    - `automation.notifications.filed`, `automation.notifications.read`, `automation.delivery.updated`: automations' own events, never automation triggers.
  - The webhook and automation trigger catalog lists every new event that has a public form. The `access:read`, `communities:read`, `communities:moderate`, `events:read` and `progress:read` catalog descriptions state what each covers.
  - `listPeople` and `getPerson` read `joinedAt` as when the person became active (when they accepted their invite), not when they were added, and a role's `holders` counts an active person whose pending invite carries the role.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`3223f65`](https://github.com/mdwt/headless-lms/commit/3223f655e3e8b5612b33a6aa11e9f0882527e503) Thanks [@mdwt](https://github.com/mdwt)! - `createModule` (`POST /api/courses/{courseId}/modules`) answers 404 when the course does not exist, instead of 500.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`503fef1`](https://github.com/mdwt/headless-lms/commit/503fef19a0f1023afac1b37be4de254f2c2aed7e) Thanks [@mdwt](https://github.com/mdwt)! - Every POST, PUT, PATCH and DELETE operation now declares the two refusals the server sends before the route runs: 413 `payload_too_large` when the request body is larger than 1 MiB, and 415 `unsupported_media_type` when the body is in a content type the API does not read (send `application/json`). Both use the standard error body `{ error, message?, requestId? }`. The SDK's response types for these operations include both statuses.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`9a4f7db`](https://github.com/mdwt/headless-lms/commit/9a4f7dbfc0ea24eb3d420a4ff881ac3b87f058ac) Thanks [@mdwt](https://github.com/mdwt)! - List filters that had one value take several, and a row is kept when it matches any of them. Repeat the parameter or separate the values with commas.

  - `listCourses`, `GET /api/courses`: `status` and `category`.
  - `listDownloads`, `GET /api/downloads`: `status` and `category`.
  - `listCommunities`, `GET /api/communities`: `status`.
  - `listEvents`, `GET /api/events`: `status` and `when` (`upcoming` and `past` together keep every event).
  - `listEntitlements`, `GET /api/entitlements`: `status` and `source`.
  - `listAutomationRuns`, `GET /api/automations/{automationId}/runs`: `status`.

  `category` is split only on repeated parameters, because a category can hold a comma. The query types `ListCoursesQuery`, `ListDownloadsQuery`, `CommunitiesQuery`, `EventsQuery`, `EntitlementsQuery` and `AutomationRunsQuery` carry these filters as arrays.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Every MCP read tool calls the same query as its route and declares its output. The tools below were added, renamed, reshaped or removed; a tool not named here is unchanged.

  **Added**

  - `list_people` and `get_person`, with the people list's filters (`search`, `status`, `orgRole`, `team`, `withoutAccessTo`, `sort`) and the person's fields. They replace `list_students`, `list_team` and `list_person_roles`, which are removed. `invite_person` returns the person; `invite_student` is removed.
  - `list_role_holders` (was `list_roles_on_content`): paged, each holder with their name, email, photo and `communityMember`.
  - `get_overview` (was `get_dashboard`) and `get_person_progress`, which takes `orgUserId` (was `get_student_analytics`).
  - `get_download` (was `list_download_files`): the download with its files. `get_community` and `get_space`.
  - `list_posts`, `get_post` and `list_flags`, with the filters and fields of their routes. `get_space_moderation_queue`, `get_community_moderation_queue` and `get_message_moderation_queue` are removed: posts awaiting review are `list_posts` with `status=pending`, flagged posts `list_posts` with `flagged=true`, and the open flags on posts, comments and messages `list_flags`, with `type=message` for messages.
  - `create_activity_comment`, `create_post_comment`, `approve_comment`, `restore_comment` and `dismiss_comment_flags`, each returning the comment. `publish_comment`, `dismiss_comment_reports`, `reply_to_comment` (create a comment with `parentId`), `dismiss_post_comment_flags`, `remove_post_comment` and `restore_post_comment` are removed; `remove_comment` covers comments on posts.
  - `get_automation`, `get_automation_run`, `list_webhooks` and `get_webhook`.
  - `list_assets` (was `list_media`), with the asset list's `kind`, `source`, `contentId`, `search` and `sort` (`filename`, `size`, `createdAt`).

  **Reshaped**

  - `list_courses`, `list_downloads`, `list_bundles`, `list_events`, `list_communities`, `list_access`, `list_comments`, `list_community_members` and `list_space_members` take the filters and sort keys of their routes and return the route's page.
  - `list_automations` takes `page`, `pageSize`, `search`, `enabled`, `trigger` and `sort` and returns a page of workflows; webhooks are in `list_webhooks`. `list_automation_runs` takes `status` and `sort`, no `search`. `rerun_automation_run` and `get_automation_run` take `runId` only. The automation and webhook tools take `automationId` and `webhookId`.
  - `create_automation` and `update_automation` return the workflow, `update_webhook` the webhook and `rerun_automation_run` the run, each as the matching read returns it.
  - `create_course` and `update_course` return the course; `update_course` takes `settings` and `update_course_settings` is removed.
  - `list_modules`, `create_module`, `rename_module`, `reorder_modules` and `delete_module` return `{ modules }`, each module with its activities. `rename_module` and `delete_module` take `moduleId` without `courseId`.
  - `create_download`, `update_download`, `add_download_file`, `rename_download_file`, `reorder_download_files` and `remove_download_file` return the download with its files. `create_bundle`, `rename_bundle`, `add_bundle_item` and `remove_bundle_item` return the bundle with its items; `list_bundles` returns each bundle's items and `list_bundle_items` is removed.
  - `get_event`, `create_event`, `update_event`, `cancel_event`, `add_event_file`, `rename_event_file`, `reorder_event_files` and `remove_event_file` return the event with its files; `list_event_files` is removed. `add_event_attendee` and `remove_event_attendee` are removed: use `grant_access` and `revoke_access` with the event id as `contentId`.
  - `create_community` and `update_community` return the community. `update_community` takes `settings`; `update_community_messaging` is removed. `list_spaces` and `reorder_spaces` return `{ spaces }`; `create_space`, `update_space`, `set_space_topics`, `add_space_link`, `remove_space_link` and `reorder_space_links` return the space. `get_space`, `update_space`, `delete_space`, `set_space_topics`, `add_space_link`, `remove_space_link` and `reorder_space_links` take `spaceId` without `communityId`.
  - `list_space_members`, `add_space_member`, `invite_space_member`, `approve_space_request`, `decline_space_request` and `remove_space_member` take `spaceId` without `communityId`. `add_space_member`, `invite_space_member`, `approve_space_request` and `remove_space_member` return the placement as `list_space_members` shows it; `decline_space_request` returns nothing.
  - `list_roles` takes `grantable`. `set_org_role`, `assign_role` and `unassign_role` return the person. `list_roles`, `get_role`, `create_role`, `update_role` and `reset_role` return the one `holders` count. `update_organization` returns the organization as `getOrganization` reads it.
  - `list_access` takes `bundleId`, `expiresBefore` and the grant list's sort keys. `grant_access` and `revoke_access` return the grant as `list_access` lists it. `get_enrollment_trend` takes `days` and an optional `contentId` and returns `{ series }`; `get_course_enrollment_trend` is removed. `list_course_learners`, `list_event_attendees`, `get_course_analytics`, `get_event_analytics` and `get_community_analytics` return the reshaped figures of their routes.
  - `list_comments` returns comments in the moderation shape, covers post comments in the communities the caller moderates, and filters on `flagged` and `communityId`.
  - `approve_post`, `remove_post`, `restore_post` and `dismiss_post_flags` take `postId` without `communityId` and return the post as `get_post` reads it.
  - `lock_chat` and `unlock_chat` take `chatId` only and return nothing. `dismiss_message_flags` takes `messageId` and `resolution` and returns the message.
  - `list_apps` returns `{ apps }`; `create_app` and `update_app` return the app.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`e1755eb`](https://github.com/mdwt/headless-lms/commit/e1755eb439345348a48348c0ee86a12a11f01934) Thanks [@mdwt](https://github.com/mdwt)! - MCP tools declare their output: `tools/list` carries an `outputSchema` for every tool that returns a resource, the same schema the result is shaped by.

  `list_automation_actions` returns `{ actions: [...] }` (was `{ result: [...] }`) and `list_automation_triggers` declares its `{ triggers: [...] }` output; both descriptions name what each entry holds and that they need `automations:read`.

  The server's instructions say that every connection sees every tool and that each call is checked against the connection's permissions, as `tools/list` behaves.

  Tool descriptions name the permission each tool needs (people, roles, apps, workflows, webhooks, access, space and community deletes) and every filter and sort key of `list_courses`, `list_downloads`, `list_events` and `list_access`.

  Every tool call is logged with the tool, the organization, the caller, the ids it named and its duration (`mcp tool called`); refused input is logged with the fields that failed (`mcp tool input refused`), and a not-found result as `mcp tool refused`.

  The request bodies of `createRole`, `updateRole`, `setOrgRole`, `assignRole` and `createInvite` describe `base`, `levels`, `team`, `permissions`, `roleKey` and `sendEmail`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`ef1a385`](https://github.com/mdwt/headless-lms/commit/ef1a3850f2e8aaf7b605ebeaaa6e8c8480310498) Thanks [@mdwt](https://github.com/mdwt)! - The cover of a course, download, event or community (`thumbnailAssetId`) and a space's `coverAssetId`, `backgroundAssetId` and `iconAssetId` take only a ready library image: any other file answers 409 "… can only use an image from the media library here", as the routes describe. A PDF or other document was accepted and its signed URL served as the cover. `ContentAssetReader.libraryAssetsFor` returns each file's `kind`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`48e53b1`](https://github.com/mdwt/headless-lms/commit/48e53b1105316a5d656c79fc367b9b3cb81e882d) Thanks [@mdwt](https://github.com/mdwt)! - Descriptions now match what the code does: `getCourseProgress` answers 401 (not 403) for a session from another organization, and 403 when the invitation is not accepted; `reportProgress` states its completion rule and when it answers 403; the `list_community_members` MCP tool is for members of the community only.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Every read goes through a query. A GET route and an MCP read tool call one query, a write that returns a resource reads it back through that query, and each resource has one shape wherever it appears.

  **How a read behaves**

  - One shape per resource. A list row, the detail, the answer of every command that returns the resource and the stream events that carry it are the same object, read for the caller who asked.
  - The access rules decide what a caller gets: 404 for an item they cannot see, as for an item that does not exist, and 403 when they lack a permission the operation requires. The same route serves staff and members; the `/api/member` routes for courses, downloads, events, communities, spaces, posts, comments, chats and uploads are gone.
  - A read returns every field of its shape to every caller it allows. No field is null because of who asks; a field that depended on the caller's permission was either moved to the read that needs the permission or removed.
  - A paged read returns `rows`, `total`, `page` and `pageSize`. A sort key is a field name, with `-` in front for descending; any other value is a 400. A filter that takes several values accepts repeated parameters and comma-separated values. A filter that takes `true` or `false` is a boolean in the spec, the SDK and MCP input.
  - The people on a discussion item (a post's `author`, a comment's `author` and `removedBy`, a message's `sender`, a chat's `participants`, a flag's `reporter`, a flagged item's `author`) share one shape: `id`, `firstName`, `lastName`, `displayName`, `headline`, `image`, `imageAssetId`, `team` and `roleName`. `team` and `roleName` are the person's badge on the community or course the item is in. The `author`, `sender` and `orgUserId` of an item are null when its author was removed from the organization.
  - `image` on a person, a grant holder, a role holder or a learner is the public URL of the profile photo the person set in this organization, or null; it is no longer read from the sign-in provider's account.
  - In the spec, every path and query parameter carries a description, a nullable enum lists `null` among its values so the SDK types it with `| null`, and a described field that refers to a shared schema keeps its description. Path parameters are named after their resource: `courseId`, `downloadId`, `activityId`, `moduleId`, `spaceId`, `automationId`, `webhookId`, `integrationId`, `assetId`, `apiKeyId`.

  **For code built on the packages**

  - `@headless-lms/core/shared/queries` exports `QueryScope`, `QueryAccess`, `GuardedQueries`, `guardQueries`, `PermissionReach`, `ContentReach`, `CommunityScope`, `scopeOf`, `reachOf`, `contentReach` and `communityScope`. Each context exports its query port and access table: `OrganizationsQueries`/`organizationsQueryAccess` with `RolesScope`; `ContentQueries`/`contentQueryAccess` with `ReadScope`, `ContentListScope` and `SpacesScope`; `EntitlementsQueries`/`entitlementsQueryAccess` with `EntitlementsScope`, `EntitlementScope`, `EnrollmentSeriesScope`, `ItemPeople` and `ItemPeopleReach`; `ProgressQueries`/`progressQueryAccess` with `OwnProgressScope`; `ReportingQueries`/`reportingQueryAccess`; `PostsQueries`/`postsQueryAccess`, `FlagsQueries`/`flagsQueryAccess`, `CommentsQueries`/`commentsQueryAccess` with `CommentsScope`, `ChatsQueries`/`chatsQueryAccess`; `AutomationsQueries`/`automationsQueryAccess` with `NotificationsScope` and `RunsScope`; `IdentityQueries`/`identityQueryAccess` with `NotificationSettingsScope` and `CommunityNotificationSettingsScope`; `IntegrationsQueries`/`integrationsQueryAccess`; `AssetsQueries`/`assetsQueryAccess` with `AssetScope` and `AssetReach`.
  - `@headless-lms/adapter-db` exports `QueryDb`, `DrizzleOrganizationsQueries`, `DrizzleContentQueries`, `DrizzleEntitlementsQueries`, `DrizzleProgressQueries`, `DrizzleReportingQueries`, `DrizzlePostsQueries`, `DrizzleFlagsQueries`, `DrizzleCommentsQueries`, `DrizzleChatsQueries`, `DrizzleAutomationsQueries`, `DrizzleIdentityQueries`, `DrizzleIntegrationsQueries` and `DrizzleAssetsQueries`, with their `*QueryPorts`. `DrizzleContentQueries`, `DrizzleEntitlementsQueries`, `DrizzleAutomationsQueries` and `DrizzleChatsQueries` take `roles` (an `OrgRoleSet`) and `fileUrls`; `DrizzleContentQueries` and `DrizzleChatsQueries` also take `links` (`AssetLinks` from `createAssetLinks` in `@headless-lms/core/assets`) to sign the files they return; `DrizzleIdentityQueries` takes `notifications`, the notification settings catalog.
  - The server's container has `queries.organizations`, `queries.content`, `queries.entitlements`, `queries.progress`, `queries.reporting`, `queries.posts`, `queries.flags`, `queries.comments`, `queries.chats`, `queries.automations`, `queries.identity`, `queries.integrations` and `queries.assets`, and no longer has `reporting`.
  - `@headless-lms/core/reporting` keeps `ReportingQueries` and `reportingQueryAccess` only. `@headless-lms/core/reporting/admin`, `@headless-lms/core/reporting/member` and the `@headless-lms/core/reporting/*` subpath export are gone, with `AdminReportService`, `AdminReportServiceParams`, `AdminReportRepository`, `MemberReportService`, `MemberReportServiceImpl`, `MemberReportServiceParams`, `MemberReportRepository` and their types. `@headless-lms/adapter-db` no longer exports `DrizzleAdminRepository` and `DrizzleMemberRepository`. Their reads live on the queries above.
  - `@headless-lms/core/content`: `ContentService` keeps `contentTypeOf`, `listContentTitles`, `getCourseSettings`, `assetsInUse`, `findBundleItems`, `listCommunitiesWithBundles`, `topicsInUse` and `libraryAssetsFor`; `getDmSettings` takes `(orgId, communityId)`. Its reads `listContent`, `listCourses`, `getCourse`, `listCourseActivityViews`, `getActivityView`, `listCourseActivityOutline`, `listCourseActivityAssets`, `listDownloads`, `getDownload`, `listDownloadAssets`, `listBundles`, `getBundle`, `listEvents`, `getEvent`, `findEvents`, `listEventAssets`, `eventFilesFor`, `listCommunities`, `getCommunity`, `getSpace`, `getCommunitySpace`, `findCourse`, `findDownload`, `findEvent`, `findBundle`, `findCommunity`, `listCommunitiesById`, `listSpaces`, `listCourseModules`, `listCourseActivities`, `listActivityOutline` and `listBundleItems` are gone, as are the commands `publishCommunity`, `unpublishCommunity` and `patchCommunitySettings`. The commands live on `CourseManagementService`, `DownloadablesService`, `EventsService`, `BundlesService` and `CommunitiesService`; `createCourse`, `createEvent`, `createCommunity` and `createSpace` return the new id and the other commands return nothing. `lookupEvent`, `lookupSpace`, `lookupSpaces`, `lookupActivity` and `lookupModule` return the stored row, or null, for a rule check in another context. `CourseManagementService.findActivityCourseStructure` returns the course status, the activity's completion setting and the published activity ids by module. `eventSight` is gone. `DrizzleContentRepository` no longer has `listCourses`, `listContent`, `listDownloads`, `listBundles`, `listEvents`, `findEventsByIds`, `listEventAssetsFor` and `listCommunities`.
  - `@headless-lms/core/organizations`: `OrganizationService` no longer has `listRoles`, `getRole`, `listTeam`, `listAssignments`, `listAssignmentsOn`, `portalIdentity`, `listOrgUserIds`, `listApiKeyRoles`, `getOrgUserProfilesByIds` and `getOrgUsersByEmails`; `updateRole`, `resetRole`, `setOrgRole`, `assignRole` and `unassignRole` return nothing, `createRole` returns the new role's key, `findRole(orgId, key)` returns a role of the organization or null, and `displayNames(orgId, orgUserIds)` returns the names people show under. `GrantReader` is `holdsAnyGrant` and `ContentItemReader` is `contentTypeOf`. `OrgRoleSet` has `detail` and no `holds`. `NotificationCatalog` no longer has `defaults`. The types `Member`, `MembersQuery`, `MemberStatus`, `AssignmentView`, `RoleHolder`, `RoleView`, `TeamRow`, `TeamQuery`, `OrgUserIdsQuery`, `ApiKeyRole` and `OrgUserProfile` are gone; `ItemRole` and `Page` are exported from `@headless-lms/core/types`. `DrizzleOrganizationsRepository` no longer has `findTeam`, `holdersOn` and `holderCounts`.
  - `@headless-lms/core/identity`: `IdentityService` keeps `assetsInUse`, `displayNames(userIds)` and `updateProfile`, which returns nothing; `profileOf`, `getUsersByIds`, `getUsersByEmails` and `listUserIds` are gone, `UserDetails` is gone, and the repository no longer reads the sign-in provider's tables. `DevicesService` no longer has `list`. `IdentityServiceImpl` takes no `fileUrls`. `notificationSettingsCategories` resolves the settings categories from the stored rows.
  - `@headless-lms/core/entitlements`: `EntitlementsService` no longer has `list` and `listSpaceMembers`, and has `contentLostBy(orgId, grant)`, the items a grant opened that the person no longer opens through any active grant. `grant` and `revoke` take no `contentType`. `EntitlementsRepository` no longer has `list` and `listSpaceMembers`; `lockActiveGrant` replaces `lockGrant` and returns the grant only while it is active. The space member commands and the `listSpaceMembers` and `getSpaceMember` queries take the space id without the community id. The types `GrantsQuery`, `PeopleReader` and `SpaceMembersQuery` are gone from `@headless-lms/core/entitlements`; `SpaceMembersQuery` names the space member list's query in `@headless-lms/core/types`.
  - `@headless-lms/core/progress`: `ProgressService` keeps `report`; `get` and `listByTargets` are gone, and `CourseReader` is `findActivityCourseStructure` only.
  - `@headless-lms/core/discussion`: `DiscussionService` no longer has `activityComments`, `postComments`, `listComments`, `replyToComment` and `publish`; `postComment` returns the new comment's id, `edit`, `remove`, `restore`, `approve` and `setReaction` return nothing, `remove`, `restore` and `resolveFlags` no longer take where the comment must be, `resolveFlags` takes the resolution, and `flag` returns the saved flag. `ActivityGetter` has `lookupActivity`, `lessonPublished` and `getCourseSettings`. `PostService` no longer has `spaceFeed`, `memberFeed`, `listOwn`, `listBookmarked`, `getPost`, `moderationQueue`, `communityModerationQueue` and `visibleTitles`; its commands return the stored `Post`, `setReaction` returns nothing, and `approve`, `remove`, `restore` and `resolveFlags` take no community id. `ChatService` no longer has `listChats`, `chat`, `directChat`, `unreadSummary`, `messages`, `messageQueue`, `messageViews`, `liveChat` and `titlesFor`; `send`, `editMessage` and `deleteMessage` return the stored message, and `lock`, `unlock` and `resolveMessageFlags` take no community id. `ChatLiveViews` has `getMessage`, `getChat` and `getChatStates`; the container builds the `ChatHub` with the guarded chat queries, and the hub renders each change for each stream's own viewer. `ChatsQueries.getChatStates` serves the live stream and no route. `DiscussionRepository` no longer has `listCommentsByActivity`, `listCommentThreadsByPost`, `commentReactionsOf`, `listOpenCommentReports`, `listComments`, `listPublishedPosts`, `listPostsByAuthor`, `listBookmarkedPosts`, `listPendingPosts`, `pendingPostCounts`, `postReactionsOf`, `bookmarkedPostsAmong`, `listOpenPostFlags`, `flaggedPostCounts`, `listOpenCommentFlagsForSpaces`, `flaggedCommentCounts`, `publishedCommentCounts`, `listChatsForUser`, `chatInboxRow`, `chatUnreadSummary`, `listMessages`, `messageAttachmentsOf`, `listOpenMessageFlags` and `messagesByIds`; `insertCommentFlag`, `findCommentFlag` and `resolveCommentFlags` replace `insertCommentReport` and `resolveCommentReports`, and `latestMessageBody` is new. `CommentReport` is `CommentFlag`. The types `ActivityComments`, `CommentReactions`, `CommentWithin`, `PostThreadsQuery`, `CommentReportSummary`, `PostReactions`, `BookmarkQuery`, `FeedQuery`, `SpaceModerationQueue`, `SpaceQueueCounts`, `CommunityModerationQueue`, `MODERATION_QUEUE_LIMIT`, `ChatListQuery`, `ChatInboxRow`, `LiveChat`, `MessageQueue`, `ContentItemTitles`, `DiscussionItemTitles`, `ItemTitle`, `ItemTitles` and `ItemTitleAccess` are gone. `@headless-lms/core/discussion` also exports `UNNAMED`, `READER_STATUSES`, `MODERATOR_STATUSES`, `PostFileUrls`, `PostCoverFile`, `PostBodyFile` and `createPostFileUrls`, which takes `AssetLinks` as `links`.
  - `@headless-lms/core/automations`: `AutomationsService` no longer has `list`, `get`, `listRuns`, `listWebhooks` and `getWebhook`; `createWebhook` returns a `CreatedWebhookSecret`, `updateWebhook` returns nothing, and `rerun` returns the stored run with its whole event. `NotificationsService` keeps `markRead` and `markAllRead`. `AutomationsRepository` no longer has `listByOrg`, `listRuns`, `listNotifications`, `findNotification` and `unreadCounts`. `publicRunEvent` is exported. The notification channel rules live here: `buildNotificationRegistries`, `buildNotificationTypeRegistry`, `buildChannelRegistry`, `emailChannel`, `pushChannel`, `emailTemplateFor`, `emailParams`, `renderPushText`, `configuredPushSender` and `EMAIL`; the reads of the notification process and the community mail are built with `notificationReads`, `communityMailReads` and `mailerLookups`; `CommunityMailReads.memberCommunityTitles` is `memberCommunityIds`; `notificationExcerpt` and `MENTION_PATTERN` are exported. `ListedNotification`, `NotificationPage`, `UnreadCounts`, `applicableCategories`, `NotificationTexts` and `DrizzleNotificationTexts` are gone. The types `Webhook`, `CreatedWebhook`, `AutomationsQuery`, `AutomationRunsQuery` and `Page` are no longer exported from `@headless-lms/core/automations`.
  - `@headless-lms/core/integrations`: `IntegrationsService` no longer has `list` and `get`; `ConnectionsRepository` and `DrizzleConnectionsRepository` no longer have `list`.
  - `@headless-lms/core/assets`: `AssetsService` has `requestUpload`, which takes `source` and returns a `PendingUpload` (the stored asset and the presigned request), `confirm`, which returns the stored asset, and `remove`; `list`, `get`, `requestMemberUpload`, `confirmOwn` and `removeOwn` are gone, and `confirm` and `remove` apply the uploader's rule to a member upload. `AssetsRepository` and `DrizzleAssetsRepository` no longer have `list`. `AssetFiles.fileLinks` is gone. The types `AssetView`, `MemberUploadInput`, `UploadTicket`, `AssetsQuery` and `Page` are no longer exported from `@headless-lms/core/assets`.
  - `@headless-lms/core/schemas` no longer exports `courseViewSchema`, `downloadViewSchema`, `activityViewSchema`, `assetUrlsSchema`, `memberEventSchema`, `memberEventSummarySchema`, `memberEventViewerSchema`, `memberEventsQuerySchema`, `listEventsQuerySchema`, `listCommunitiesQuerySchema`, `commentViewSchema`, `flagViewSchema`, `commentReportSchema`, `commentReportSummarySchema`, `postViewSchema`, `flaggedCommentViewSchema`, `messageViewSchema`, `liveMessageSchema`, `webhookSchema`, `assetViewSchema` and `userProfileViewSchema`, nor the types `CourseView`, `DownloadView`, `ActivityView`, `AssetUrls`, `CommentView`, `FlagView`, `PostView`, `FlaggedComment`, `FlaggedCommentView`, `MessageView`, `LiveMessage`, `UserProfileView` and `AssetView`. The schemas each read uses are named in the changeset of its context.
  - Migration `0028_drop_content_access` drops the database view of the content items each active grant opens; queries use the shared access conditions instead.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Assets and integration connections are read through queries, and uploads have one flow for library files and a member's own files.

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

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Workflows, webhooks, their runs and a member's notifications are read through the automations queries; the workflow and webhook lists are paged.

  **Workflows and webhooks**

  - `listAutomations`, `GET /api/automations`: a page of workflows only, each `orgId`, `id`, `name`, `description`, `triggers`, `actions` (each `type`, `input`), `enabled`, `filter`, `createdAt` and `updatedAt`; `kind` is gone from the row and the `kind` filter from the query. Filters: `search` (name, description, triggers and action types), `enabled` and `trigger` (one or more trigger types). Sort keys: `name`, `trigger`, `steps`, `createdAt` and `updatedAt`; `-createdAt` by default.
  - `getAutomation`, `GET /api/automations/{automationId}`: one workflow in the shape of a row; a webhook's id answers 404. `createAutomation` and `updateAutomation` return the workflow as `getAutomation` does.
  - `listWebhooks`, `GET /api/automations/webhooks`: a page of webhooks, each `orgId`, `id`, `url`, `events`, `description`, `enabled`, `createdAt` and `updatedAt`. Filters: `search` (URL, description and events), `enabled` and `event` (one or more event types). Sort keys: `url`, `events`, `createdAt` and `updatedAt`; `-createdAt` by default.
  - `getWebhook`, `GET /api/automations/webhooks/{webhookId}`: the same fields. `createWebhook` returns them with `secret`; `updateWebhook` returns the webhook as `getWebhook` reads it afterwards.

  **Runs**

  - `listAutomationRuns`, `GET /api/automations/{automationId}/runs`: a page of the runs of one workflow or the deliveries of one webhook. Each row has `orgId`, `id`, `automationId`, `trigger`, `eventId`, `event` (`type`, `version`, `id`, `orgId`, `occurredAt`, `data`, the fields a webhook delivery of that event carries), `status`, `actionResults` (each `index`, `type`, `status`, `error`, `recipients`), `startedAt`, `finishedAt`, `createdAt` and `updatedAt`. Filter `status`; sort keys `startedAt` (latest first by default), `finishedAt` and `status`; `search` is no longer a parameter. Runs of an event the caller may not read are left out, by the same permissions a webhook on that event needs. Runs stay after their automation is deleted, so an unknown id answers an empty page.
  - `getAutomationRun`, `GET /api/automations/runs/{runId}`: one run in the shape of a row, 404 for a run the caller may not read.
  - `rerunAutomationRun`, `POST /api/automations/runs/{runId}/rerun`, keyed by the run id alone, returns the run as the list reads it after the rerun was dispatched. `createAutomation`, `updateAutomation` and `rerunAutomationRun` answer 403 when the caller lacks the read permission of an event trigger or of the run's event.
  - `createAutomation` and `updateAutomation` (and the MCP tools `create_automation` and `update_automation`) answer 400 when a `sendEmail` action names a template that cannot be sent for one of the workflow's triggers, such as `courseCompleted` on `progress.record.completed`; such a workflow was accepted before and every run of it failed. An update is checked against the triggers and actions the workflow ends up with.
  - `listAvailableIntegrations`, the action and trigger lists describe each field.

  **Notifications**

  - `listMemberNotifications`, `GET /api/member/notifications`: each row has `id`, `type`, `scope`, `reasons`, `matchedReason`, `category`, `display`, `community` (`id`, `title`), `space` (`id`, `name`), `actor` (`orgUserId`, `name`, `imageUrl`, `team`, `roleName`; `team` and `roleName` are the person's badge in the notification's community), `subject`, `parent`, `createdAt` and `readAt`. `subject` and `parent` carry `type`, `id`, `title` and `excerpt`, the start of the text for a comment or a message and null for anything else; a comment's `title` is the title of its post or lesson, a message's the chat's name. A notification in a community the caller can no longer open is left out of the rows, `total` and `unreadCount`. `subject`, `parent` and `space` are returned also when the caller can no longer open them; they are null when the item was deleted, for a deleted message, and for a comment or post that is not published unless the caller wrote it or moderates where it is. Filters, paging and the newest-first order are unchanged.
  - `getMemberNotification`, `GET /api/member/notifications/{notificationId}`: the same shape; 404 also for a notification in a community the caller can no longer open.
  - `getMemberNotificationUnreadCounts`, `GET /api/member/notifications/unread-counts`: `{ org, communities: [{ communityId, unread }] }`, one entry per community the caller can open, ordered by community id, by the same rule as the list, so each count equals the list's `unreadCount` for that community.
  - `@headless-lms/core/schemas` exports `automationListItemSchema`, `automationDetailSchema`, `automationsQuerySchema`, `automationSortSchema`, `webhookListItemSchema`, `webhookDetailSchema`, `webhooksQuerySchema`, `webhookSortSchema`, `createdWebhookSchema`, `automationRunListItemSchema`, `automationRunDetailSchema`, `automationRunEventSchema`, `automationRunSortSchema`, `automationRunsQuerySchema`, `automationActionResultSchema`, `notificationListItemSchema`, `notificationDetailSchema`, `notificationItemSchema`, `notificationActorSchema` and `notificationUnreadCountsSchema`, with their types in `@headless-lms/core/types`. `AutomationRunListItem.actionResults` items use `AutomationActionResult`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Courses, modules, activities, downloads, bundles, events, communities and spaces are each one resource with one shape, served to staff and members by the same routes.

  A caller sees a course, download or event when they hold its type's read permission on it (`courses:read`, `downloads:read`, `events:read`) in any status, or when it is published and an active grant opens it to them, directly or through a bundle. A caller sees a community when they are a member of it: they hold `communities:read` on it, or an active grant opens the published community to them. `communities:moderate` counts only inside a community the caller is a member of; a holder who is not a member gets 404 on the community, its spaces, posts, comments, flags and member lists. A list returns the items the caller can see and an empty page when there are none; a detail answers 404 for an item the caller cannot see.

  **Courses, modules and activities**

  - `listCourses`, `GET /api/courses`: for any member of the organization. Each row has `orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `category`, `thumbnailAssetId`, `settings`, `createdAt`, `updatedAt`, `thumbnailUrl`, `lessonCount` (published activities) and `progress` (`percent`, `completedLessons`, `startedLessons`, `completedAt`, `lastActivityAt`), which is null unless the course is published and the caller holds an active grant to it. Filters: `search`, `status`, `category`, `granted` (`true` keeps the published courses a grant opens to the caller), `permitted` (`true` keeps the courses the caller holds `courses:read` on) and `progress` (`not_started`, `in_progress` or `completed`, over the courses a grant opens to the caller). Sort keys: `title`, `slug`, `status`, `category`, `createdAt`, `updatedAt`, `progress` and `lastActivityAt`; courses without a progress value come last. Titles sort ignoring case.
  - `getCourse`, `GET /api/courses/{courseId}`: the same row. `createCourse` and `updateCourse` return it; `updateCourse` takes `settings`, merged into the stored settings.
  - `listModules`, `GET /api/courses/{courseId}/modules`: each module has `orgId`, `id`, `courseId`, `title`, `seq`, `createdAt`, `updatedAt` and `activities`, each `id`, `seq`, `title`, `type` and `published`. A caller without `courses:read` on the course gets the published activities only. `createModule`, `reorderModules`, `updateModule`, `deleteModule`, `createActivity`, `reorderActivities`, `updateActivity` and `deleteActivity` return the course's modules as `listModules` does.
  - `listActivities`, `GET /api/courses/{courseId}/activities`, and `getActivity`, `GET /api/activities/{activityId}`: each activity has `orgId`, `id`, `moduleId`, `courseId`, `seq`, `settings`, `createdAt`, `updatedAt` and `files`, in order, each `assetId`, `seq`, `url`, `filename`, `contentType`, `size` and `kind`. `files` replaces `assetUrls`. The list is ordered by module, then by position. A caller without `courses:read` on the course gets the published activities only.
  - `updateActivity`: `settings` is an object whose keys replace the same keys of the stored settings; keys left out keep their value, and leaving `settings` out keeps all of them, so `{ "settings": { "published": true } }` publishes without sending the rest.

  **Downloads**

  - `listDownloads`, `GET /api/downloads`: for any member of the organization. Each row has `orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `category`, `thumbnailAssetId`, `createdAt`, `updatedAt`, `thumbnailUrl`, `fileCount` and `totalSize` in bytes. Filters: `search`, `status`, `category`, `granted` and `permitted`. Sort keys: `title`, `slug`, `status`, `category`, `createdAt` and `updatedAt`.
  - `getDownload`, `GET /api/downloads/{downloadId}`: the row with `files`, in order, each `assetId`, `seq`, `displayName`, `filename`, `contentType`, `size` and `url`. `accessCount`, the number of people an active grant opens the download to, directly or through a bundle, is returned to every caller who may read the download. `createDownload`, `updateDownload`, `addDownloadAsset`, `reorderDownloadAssets`, `renameDownloadAsset` and `removeDownloadAsset` return the download as `getDownload` does.

  **Bundles**

  - `listBundles`, `GET /api/bundles`, and `getBundle`, `GET /api/bundles/{bundleId}`: each bundle has `orgId`, `id`, `name`, `createdAt`, `updatedAt` and `items`, each `contentId`, `type` and `title`. Sort keys: `name`, `createdAt` and `updatedAt`. `createBundle`, `updateBundle`, `addBundleItem` and `removeBundleItem` return the bundle as `getBundle` does.
  - `listContent`, `GET /api/content`: `id`, `type`, `title` and `status` of courses, downloads, communities and events; courses, downloads and events only to a caller who may read the type; communities as `listCommunities` lists them, the ones the caller is a member of (an active grant to the published community or `communities:read` on it), so a member with no permission gets their communities and no 403. Filters `search`, `type` and `ids`; sorted by title ignoring case, `-title` reverses.

  **Events**

  - `listEvents`, `GET /api/events`: needs no permission. A caller gets the events they hold `events:read` on, the published and canceled events an active grant opens to them, and the published `public` events. Each row has `orgId`, `id`, `type`, `title`, `description`, `thumbnailAssetId`, `thumbnailUrl`, `status`, `startsAt`, `endsAt`, `timeZone`, `location`, `recording`, `settings` (`type`, `capacity`, `notifications`, `replay`), `createdAt`, `updatedAt`, `attendeeCount`, `placesLeft`, `attendees` (the first 10 by grant date, each `orgUserId`, `name`, `avatarUrl`) and `attending`. Every caller who sees the event gets its `location` and `recording`; `recording` is null only when none is set. Filters: `search`, `status`, `from`, `to`, `when` (`upcoming` or `past`), `attending` and `permitted`. Sort keys: `startsAt` (the default) and `title`, ignoring case.
  - `getEvent`, `GET /api/events/{eventId}`: the row plus `files`, in order, each `orgId`, `id`, `eventId`, `assetId`, `seq`, `displayName`, `filename`, `contentType`, `size`, `url`, `createdAt` and `updatedAt`, for every caller who sees the event. `createEvent`, `updateEvent`, `cancelEvent`, `addEventAsset`, `reorderEventAssets`, `renameEventAsset` and `removeEventAsset` return the event as `getEvent` does. `removeEventAsset` and `renameEventAsset` answer 404 for a file the event does not have.
  - `getEventCalendar`, `GET /api/events/{eventId}/calendar`, for a caller who sees the event. The `viewer` flags of the removed member event routes are gone: `attending` is on the event and permissions come from `getMyPermissions`.

  **Communities**

  - `listCommunities`, `GET /api/communities`: needs no permission. Each row has `orgId`, `id`, `type`, `title`, `slug`, `description`, `status`, `thumbnailAssetId`, `thumbnailUrl`, `settings` (`dm`, `digest`), `createdAt`, `updatedAt`, `memberCount` and `spaceCount`. `memberCount` counts the members as `listCommunityMembers` lists them: the people an active grant opens the published community to, directly or through a bundle, and the holders of `communities:read` on it; a grant to a draft community does not count. Filters: `search`, `status` and `permitted` (`true` keeps the communities the caller holds `communities:read` on). Sort keys: `title` (ignoring case), `slug`, `status`, `createdAt` and `updatedAt`; `-createdAt` by default.
  - `getCommunity`, `GET /api/communities/{communityId}`: the same row. `createCommunity` and `updateCommunity` return it. `updateCommunity` takes `status`, to publish and unpublish, and `settings`: the direct-message settings and `digest`.
  - `listSpaces`, `GET /api/communities/{communityId}/spaces`, and `getSpace`, `GET /api/spaces/{spaceId}`: for a caller who sees the community. Each space has `orgId`, `id`, `communityId`, `name`, `description`, `seq`, `accessRule`, `capacity`, `settings`, `coverAssetId`, `backgroundAssetId`, `iconAssetId`, `coverUrl`, `backgroundUrl`, `iconUrl`, `createdAt`, `updatedAt`, `topics`, `links` (each with the `type` and `title` of what it links; a link to an unpublished item is left out unless the caller may read it), `memberCount`, `standing` (the status of the caller's place, or null), `locked`, `full` and `subscription`. For an `all_members` space `memberCount` counts the members of the community; for a `by_request` or `by_invite` space the active placements whose holder still holds the community. A space the caller cannot open comes back whole with `locked` true; `subscription` is the caller's mute while it applies, locked or not. A `by_invite` space is left out unless the caller opens every space or holds a place in it that is not revoked. `createSpace`, `updateSpace`, `setSpaceTopics`, `addSpaceLink`, `removeSpaceLink` and `reorderSpaceLinks` return the space as `getSpace` does; `reorderSpaces` returns the spaces as `listSpaces` does.
  - `setSpaceSubscription`, `PUT /api/spaces/{spaceId}/subscription`: 404 for a space the caller cannot open.
  - `@headless-lms/core/schemas` exports `courseListItemSchema`, `courseDetailSchema`, `courseProgressSummarySchema`, `courseProgressStateSchema`, `courseSortSchema`, `moduleListItemSchema`, `moduleActivitySchema`, `activityListItemSchema`, `activityDetailSchema`, `activityFileSchema`, `downloadListItemSchema`, `downloadDetailSchema`, `downloadSortSchema`, `bundleListItemSchema`, `bundleDetailSchema`, `bundleContentSchema`, `bundleSortSchema`, `eventListItemSchema`, `eventDetailSchema`, `eventsQuerySchema`, `eventWhenSchema`, `eventCalendarEntrySchema`, `communityListItemSchema`, `communityDetailSchema`, `communitiesQuerySchema`, `communitySortSchema`, `spaceListItemSchema`, `spaceDetailSchema` and `spaceLinkListItemSchema`, with their types in `@headless-lms/core/types`. `downloadFileSchema` no longer carries the link row's `orgId`, `id`, `downloadId`, `createdAt` and `updatedAt`. `@headless-lms/core/content` exports `eventCalendar(entry, now)`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Posts, comments, chats and messages each have one shape, read through queries, and the open flags of a community are one list. A moderator reads flags, a removed comment's text and a deleted message's content through the moderation reads; every other read returns the same fields to every caller it allows.

  **Posts**

  - A post (`getPost`, each row of `listPosts` and the answer of every post command) has `orgId`, `id`, `communityId`, `spaceId`, `space` (`id`, `name`), `orgUserId`, `author`, `topicId`, `title`, `body`, `extra`, `coverAssetId`, `coverUrl`, `status`, `scheduledAt`, `publishedAt`, `removedBy`, `pinned`, `commentsClosed`, `reactionsEnabled`, `assets`, `reactions`, `viewerReaction`, `commentCount`, `subscription`, `bookmarked`, `mentions` (each `orgUserId`, `name`), `createdAt` and `updatedAt`. A post carries no `flags`; a moderator reads them through `listFlags`.
  - `listPosts`, `GET /api/communities/{communityId}/posts`: for a member of the community, 404 otherwise. The posts in the spaces the caller can open: published posts, the caller's own posts in every status and, for a holder of `communities:moderate` on the community, pending and removed posts. Filters: `status` (several values), `spaceId`, `topicId`, `author` (`me` or an org user id), `bookmarked` and `flagged`; a filter keeps fewer rows and never refuses, except `flagged`, which requires `communities:moderate` on the community (403). A space the caller cannot open or an unknown topic gives no rows. Sort keys: `pinned` (the default: pinned first, then newest published), `publishedAt`, `createdAt`, `bookmarkedAt` and `flaggedAt`; `flaggedAt` requires `communities:moderate` on the community (403).
  - `setPostReaction` and `clearPostReaction` return the post with the new counts. `flagPost` returns the post with status 200, in place of the flag with 201; flagging a post a second time changes nothing. `resolvePostFlags` returns the post with status 200, in place of a 204.
  - `createPost` takes `spaceId` in the body.

  **Comments**

  - A comment (`listActivityComments`, `listPostComments` and every comment command) has `id`, `parentId`, `activity` (`id`, `title`, `courseId`, `courseTitle`; null for a comment on a post), `post` (`id`, `title`, `spaceId`, `communityId`; null for a comment on an activity), `author`, `authorEmail` (the author's email, for every caller who may read the comment; null when the author was removed from the organization), `body`, `status`, `removedBy`, `reactions`, `viewerReaction` (null without a reaction), `mentions` (each `orgUserId`, `name`), `createdAt` and `updatedAt`. `activity` and `post` replace `activityId`, `postId` and `communityId`. A removed comment has `body` null and `mentions` empty for every caller.
  - `listComments`, `GET /api/comments`: for a holder of `courses:moderate` or `communities:moderate` on the organization or on at least one course or community, 403 otherwise. The comments on the activities of the courses the caller holds `courses:moderate` on and on the posts they can see in the communities they hold `communities:moderate` on, in every status. Rows are the comment shape with `body` and `mentions` always filled, also for a removed comment, and `flags` (the open flags, oldest first, each `id`, `reporter`, `reason`, `createdAt`). Filters: `search`, `status`, `flagged`, `courseId`, `communityId`, `activityId` and `orgUserId`. Sort keys: `createdAt` (`-createdAt` by default), `updatedAt`, `status` and `title`. `counts` has `pending`, `published`, `removed` and `flagged`.
  - `listActivityComments`, `GET /api/activities/{activityId}/comments`: for anyone who can open the activity (`courses:read` on its course, or an active grant while the course and the activity are published), 404 otherwise. A page (`page`, `pageSize`) with `config`, the activity's resolved comment settings. Rows come in thread order, each top-level comment oldest first followed by its replies; the page size and `total` count top-level comments. A comment awaiting review is listed for its author and the course's moderators only. Comments on a draft course or an unpublished lesson are not returned to a grant holder without `courses:read`, here, in `listComments` or in notifications.
  - `listPostComments`, `GET /api/posts/{postId}/comments`: rows in thread order, in the comment shape.
  - `approveComment` publishes a comment awaiting review, `restoreComment` publishes a removed comment again, `removeComment` removes one for its author or a moderator. `editComment` edits the body; `PATCH /api/comments/{commentId}` no longer publishes a comment. `setCommentReaction` and `clearCommentReaction` return the comment, in place of `{ reactions, viewerReaction }`. `flagComment` returns the comment, in place of the flag; flagging a comment a second time changes nothing, also after the first flag was resolved. `resolveCommentFlags` returns the comment, in place of a 204, and writes the `resolution` from the body.
  - The comment commands (`createActivityComment`, `editComment`, `removeComment`, `restoreComment`, `approveComment`, `setCommentReaction`, `clearCommentReaction`, `flagComment`, `resolveCommentFlags`) answer 404, not 403, when the caller cannot open the activity, and 404 for a comment awaiting review to anyone other than its author and its moderators.

  **Flags**

  - `listFlags`, `GET /api/communities/{communityId}/flags`: for a holder of `communities:moderate` on the community (403 otherwise) who is a member of it (404 otherwise). One row per item with at least one open flag: a post, a comment on a post or a chat message of the community. Each row has `type` (`post`, `comment` or `message`), `item`, `space` (`id`, `name`) for a post or comment or `chat` (`id`, `kind`, `lockedAt`, `participantCount`) for a message, `flags` (every open flag on the item, oldest first: `id`, `reporter`, `reason`, `createdAt`) and `flaggedAt` (when the oldest open flag was raised). A post's `item` has `id`, `title`, `body`, `status`, `author`, `mentions` and `createdAt`; a comment's `id`, `postId`, `postTitle`, `body`, `status`, `author`, `mentions` and `createdAt`; a message's `id`, `body`, `deletedAt`, `attachments` (each `assetId`, `url`), `author`, `mentions` and `createdAt`. A message comes with its text and files also when its sender deleted it, and a comment with its text also when it is removed. Filters: `type`, `spaceId` and `itemId`. Rows are ordered by `flaggedAt`, oldest first. `total` and `counts` (`post`, `comment`, `message`) count flagged items.

  **Chats and messages**

  - A chat (`listChats`, `getChat`, the commands that return a chat and the `chat.updated` event of the stream) has `id`, `communityId`, `kind` (`direct` or `group`), `status` (`pending`, `open` or `closed`), `createdBy`, `lockedAt`, `lockedBy`, `createdAt`, `updatedAt`, `participants`, `request` (true for a pending direct chat someone else started), `lastReadMessageId`, `unread`, `subscription` (`state`, `mutedUntil`, or null) and `lastMessage` (`id`, `orgUserId`, `body`, `createdAt`, `deletedAt`, or null; `body` is empty for a deleted message). The chat's fields are no longer nested under `chat`, and `orgId` and `participantIds` are gone: read the ids from `participants`.
  - A message (`listMessages`, the commands that return a message and the `message.created` and `message.updated` events of the stream) has `id`, `communityId`, `chatId`, `orgUserId`, `body`, `replyToId`, `clientId`, `editedAt`, `deletedAt`, `createdAt`, `updatedAt`, `sender`, `attachments` (each `assetId`, `url`), `reactions`, `viewerReaction` and `mentions` (each `orgUserId`, `name`). `orgId` is gone. A deleted message has an empty `body`, no `attachments` and no `mentions` for every caller.
  - `listChats`, `GET /api/communities/{communityId}/chats`: for a member of the community, 404 otherwise. The chats the caller is in now, most recently changed first. The page also has `unread` and `requests`, the caller's totals in the community whatever the filters. Filters: `requests` (`true` keeps the pending message requests to the caller, `false` every other chat) and `with`, an org user id that keeps only the direct chat with that person.
  - `getChat`, `GET /api/chats/{chatId}`, and `listMessages`, `GET /api/chats/{chatId}/messages`: a caller who is not in the chat gets 404.
  - Added `listBlocks`, `GET /api/communities/{communityId}/blocks`: for a member of the community; anyone else gets 404. A page of the people the caller blocked in the community, newest block first: each row has `person` (`id`, `firstName`, `lastName`, `displayName`, `headline`, `image`, `imageAssetId`, `team`, `roleName`; the badge on the community) and `createdAt`. Blocks other people made of the caller are not listed.
  - `streamChatEvents`, `GET /api/communities/{communityId}/chats/events`: `chat.updated` carries `chat` in the chat shape, read for each viewer, and no longer `participants` next to it; `message.created` and `message.updated` carry the message in the message shape with the viewer's own `viewerReaction`.
  - `startDirectChat`, `startGroupChat`, `addChatParticipant` and `acceptChat` return the chat. `leaveChat`, `lockChat` and `unlockChat` return 204 with no body. `sendChatMessage`, `editChatMessage`, `deleteChatMessage`, `setMessageReaction` and `clearMessageReaction` return the message. `flagMessage` returns the message with status 200, in place of the flag with 201; flagging a message a second time changes nothing. `resolveMessageFlags` returns the message with status 200, in place of a 204; a moderator reads it without being in the chat. The chat commands answer 400 for an invalid body, for naming yourself, for attachments without a message and for a request without a message, where the descriptions said 409.
  - `@headless-lms/core/schemas` exports `commentAuthorSchema`, `commentListItemSchema`, `commentDetailSchema`, `commentModerationItemSchema`, `commentActivitySchema`, `commentPostSchema`, `commentCountsSchema`, `commentsSortSchema`, `listCommentsQuerySchema`, `commentThreadsQuerySchema`, `commentFlagSchema`, `flagListItemSchema`, `mentionListItemSchema`, `subscriptionDetailSchema`, `postListItemSchema`, `postDetailSchema`, `postSpaceRefSchema`, `postsQuerySchema`, `postsSortSchema`, `flaggedPostSchema`, `flaggedCommentSchema`, `flaggedMessageSchema`, `flaggedItemSchema`, `flagItemTypeSchema`, `flagCountsSchema`, `flagsPageSchema`, `flagsQuerySchema`, `chatListItemSchema`, `chatDetailSchema`, `chatsPageSchema`, `chatsQuerySchema`, `chatStatesSchema`, `messageListItemSchema`, `messageDetailSchema` and `messagesQuerySchema`, with their types in `@headless-lms/core/types`: `CommentAuthor`, `CommentListItem`, `CommentDetail`, `CommentModerationItem`, `FlagListItem`, `MentionListItem`, `SubscriptionDetail`, `PostListItem`, `PostDetail`, `FlaggedItem`, `FlagsPage`, `ChatListItem`, `ChatDetail`, `ChatsPage`, `ChatStates`, `MessageListItem`, `MessageDetail`, `ActivityCommentsPage` and `CommentsPage`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Grants, course learners, event attendees, the enrollment series and the members of a community and of a space are read through the entitlements queries, and an event is granted and revoked like any other content.

  The people of an item are covered by the item's people permission: `progress:read` on a course, `events:read` on an event, `communities:moderate` on a community. Data across items needs `access:read` and `people:read`.

  **Grants**

  - `listEntitlements`, `GET /api/entitlements`: every grant of the organization for a caller with `access:read` and `people:read`. Without them, a caller who holds the item's people permission on the item named in `contentId` gets the grants to that item, 404 when the item is not of a type the caller holds that permission for, and any other caller gets 403. Each row has `orgId`, `id`, `orgUserId`, `bundleId`, `contentId`, `status`, `source`, `grantedAt`, `expiresAt`, `revokedAt`, `createdAt`, `updatedAt`, `firstName`, `lastName`, `email`, `image` and `target` (`type`, `id`, `title`). `status` is the status as it reads at the time of the request, `active`, `expired` or `revoked`. The holder's name, email and photo are filled for every allowed caller; an invited holder shows only the email of the organization's invite. Filters: `search`, `status`, `source`, `orgUserId`, `contentId` (grants to that item, not to a bundle that holds it), `bundleId`, `type` and `expiresBefore` (grants that end at or before that time). Sort keys: `grantedAt`, `expiresAt`, `status`, `source`, `firstName`, `lastName`, `email` and `contentTitle`.
  - `grantEntitlement`, `POST /api/entitlements`, and `revokeEntitlement`, `POST /api/entitlements/revoke`, return the grant as `listEntitlements` lists it, read back for the caller: with `access:read` and `people:read`, when the grant is their own, or with the item's people permission; any other caller gets 404 after the write. They are the one way to grant and revoke an event: a person's own `orgUserId` registers them for a published event or cancels their registration, another id adds or removes an attendee.
  - `listEnrollmentSeries`, `GET /api/entitlements/series`: the grants made per UTC day for the last `days` days (1 to 365), as `date` (`YYYY-MM-DD`) and `count`, a point for every day, oldest first. Without `contentId` it counts every grant of the organization and needs `analytics:read`. With `contentId` it counts the grants that open that course, download, community or event, to it or to a bundle that holds it now, and needs the item's people permission; 403 without it. A grant counts on the day it was made or last made active again, whatever its status now.

  **Learners and attendees**

  - `listCourseLearners`, `GET /api/courses/{courseId}/learners`: needs `progress:read` on the course. One row per person a grant opens the course to, through the course or a bundle that holds it, active, expired or revoked: `id`, `firstName`, `lastName`, `email`, `image`, `status`, `source`, `grantedAt`, `expiresAt`, `revokedAt`, `totalActivities`, `completedActivities`, `progress`, `lastActivityAt` and `completedAt`; of several grants the active one is shown before an expired one, an expired one before a revoked one. The page has `counts` per grant status. Filters `search` and `status`; sort keys `name` (first name, then last name, then email), `grantedAt`, `lastActivityAt` and `progress`. Dates are date-times.
  - `listEventAttendees`, `GET /api/events/{eventId}/attendees`: needs `events:read` on the event. One row per person an active grant opens the event to, each once: `orgUserId`, `name`, `email`, `avatarUrl`, `source` (`self`, `manual`, `automation`, or `bundle` for someone who attends only through a bundle) and `grantedAt`, oldest grant first.

  **Community and space members**

  - `listCommunityMembers`, `GET /api/communities/{communityId}/members`: for a member of the community; anyone else gets 404, a holder of `communities:moderate` who is not a member included. A member is a person an active grant opens the published community to, directly or through a bundle, or who holds `communities:read` on it; the owner and admins are listed. Each row has `orgUserId`, `firstName`, `lastName`, `displayName`, `headline`, `bio`, `image`, `email`, `team`, `roleName` and `opensEverySpace`. Every caller who may read the list gets each person's `email`, and `search` matches names and emails. Filters: `search`, `team`, `notInSpace` and `excluding`. Sort keys: `name` (the default), `firstName` and `lastName`.
  - `listSpaceMembers`, `GET /api/spaces/{spaceId}/members`: for a caller who can open the space; anyone else gets 404. Each row is one placement with the person joined: `id` (the placement), `orgUserId`, `firstName`, `lastName`, `displayName`, `headline`, `bio`, `image`, `email`, `team`, `roleName`, `status`, `source`, `createdAt` and `updatedAt`; the page has `counts` per status. Every caller who may read the list gets each person's `email`, and `search` matches names and emails. A member with `communities:moderate` sees every placement, anyone else `active` ones only. Active placements of people who no longer hold the community are left out of the rows and the counts. People who open every space are not listed. Filters `status` and `search`; sort keys `createdAt` (the default), `updatedAt` and `name`.
  - `addSpaceMember`, `inviteSpaceMember`, `approveSpaceRequest`, `removeSpaceMember`, `requestSpaceMembership` and `acceptSpaceInvite` return the placement in the shape of a `listSpaceMembers` row. `declineSpaceRequest`, `refuseSpaceInvite` and `leaveSpace` delete the placement and answer 204 with no body.
  - `@headless-lms/core/schemas` exports `grantStatusSchema`, `entitlementListItemSchema`, `entitlementDetailSchema`, `entitlementSortSchema`, `entitlementsQuerySchema`, `entitlementTargetTypeSchema`, `courseLearnerSchema`, `courseLearnerSortSchema`, `courseLearnersQuerySchema`, `courseLearnerCountsSchema`, `courseLearnersPageSchema`, `eventAttendeesQuerySchema`, `enrollmentPointSchema`, `enrollmentSeriesQuerySchema`, `communityMemberListItemSchema`, `communityMemberSortSchema`, `communityMembersQuerySchema`, `spaceMemberListItemSchema`, `spaceMemberDetailSchema`, `spaceMemberSortSchema`, `spaceMembersQuerySchema`, `spaceMemberCountsSchema` and `spaceMembersPageSchema`, with their types in `@headless-lms/core/types`. `entitlementTargetSchema` has `id`. `OrgRoleSet.defaults` are the full role definitions.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - A member's own profile, devices and notification settings are read through the identity queries `getMemberProfile`, `listMemberDevices`, `getMemberDevice`, `getMemberNotificationSettings` and `getMemberCommunityNotificationSettings`.

  - `getMemberProfile`, `GET /api/member/profile`, and `updateMemberProfile`, `PATCH /api/member/profile`: `userId`, `displayName`, `headline`, `bio`, `imageAssetId`, `imageUrl`, `extra`, `createdAt` and `updatedAt`. `createdAt` and `updatedAt` are null until the profile is first saved; they were the Unix epoch before. `imageAssetId` is null when no photo is set and when the photo was uploaded in another organization; `imageUrl` is null when `imageAssetId` is.
  - `listMemberDevices`, `GET /api/member/devices`, and `registerMemberDevice`, `POST /api/member/devices`: one device shape, `id`, `provider` (`apns`, `fcm` or `webpush`), `token`, `p256dh`, `auth`, `appId`, `environment` (`production`, `sandbox` or null) and `lastSeenAt`. `registerMemberDevice` did not return `lastSeenAt` before.
  - `getMemberNotificationSettings`, `GET /api/member/settings/notifications` (`NotificationSettings`, was `OrgNotificationSettings`), and `getMemberCommunityNotificationSettings`, `GET /api/member/communities/{communityId}/settings/notifications` (`CommunityNotificationSettings`): `categories`, each `key`, `perSpace`, `channels` (each `channel`, `enabled`, `default`, `source`, `locked`) and `spaces`, which is null for a category that is not per space instead of missing. The community settings also carry `communityId` and `digest`.
  - `setMemberNotificationSettings` and `setMemberCommunityNotificationSettings` answer 200 with the settings as the GET reads them afterwards, in place of 204.
  - `@headless-lms/core/schemas` exports `profileDetailSchema`, `deviceListItemSchema`, `deviceDetailSchema`, `pushProviderSchema`, `apnsEnvironmentSchema`, `notificationSettingsSchema`, `communityNotificationSettingsSchema`, `notificationSettingsCategorySchema`, `notificationSettingChannelSchema` and `channelSourceSchema`, with their types in `@headless-lms/core/types`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - The people of an organization, the holders of a role on an item, the roles, the organization and the caller's own permissions are each one read.

  **People**

  - `listPeople`, `GET /api/organizations/people`: every person of the organization, invited people included; needs `people:read`. Each row has `id`, `firstName`, `lastName`, `email`, `image`, `status` (`active` or `invited`), `joinedAt` (when the person accepted their invite; null for an invited person), `invitedAt`, `orgRole` (`key`, `name`), `isOwner`, `items` (the roles held on content items, each `contentId`, `contentType`, `title`, `roleKey`, `roleName`), `entitlementCount`, `avgProgress` and `lastActiveAt`. Of an invited person only the email and the role on the organization's own invite are shown; name and photo are null until they accept. Filters: `search`, `email` (keeps the person whose email is exactly that address, ignoring case; an invited person matches on their invite's email), `status` and `orgRole` (several values, repeated or comma-separated; `orgRole` filters on the org role only, `member` included), `team` (`true` keeps people whose org role, or a role they hold on an item, has its `team` flag set) and `withoutAccessTo`. Sort keys: `name` (the default), `lastName`, `email`, `role`, `status`, `joinedAt`, `invitedAt`, `entitlementCount`, `avgProgress` and `lastActiveAt`. Dates are date-times.
  - `getPerson`, `GET /api/organizations/people/{orgUserId}`: one person in the shape of a row; 404 for an id the organization does not have.
  - `createInvite`, `setOrgRole`, `assignRole` and `unassignRole` return the person as `getPerson` reads them, in place of the invite or the list of assignments.
  - `listRoleHolders`, `GET /api/organizations/content/{contentId}/roles`: needs `people:read`; a page (`page`, `pageSize`) of the people who hold a role on one course, download, community or event, oldest assignment first. Each row has `orgUserId`, `roleKey`, `roleName`, `contentId`, `contentType`, `firstName`, `lastName`, `email`, `image` and `communityMember` (whether the holder can open the community; null for another type). People who reach the item through their org role alone are not listed. 404 for an id the organization has no content item with.

  **Roles**

  - `listRoles`, `GET /api/organizations/roles`, takes `grantable`. Without it, `roles:read` is required. With `grantable=true`, `api_keys:write` and a signed-in person are required instead (an API key or app token gets 403, as `createApiKey` refuses them), and the list keeps the roles whose every permission the caller holds on the organization or on any content item, the roles the caller can put on an API key.
  - `listRoles`, `getRole`, `createRole`, `updateRole` and `resetRole` return `key`, `name`, `description`, `base`, `levels`, `team`, `permissions`, `system`, `added`, `customized`, `holders` and `givable`. `holders` has one definition in all five: the people who hold the role as their org role, on their pending invite or on a content item, each counted once; `member` is counted.
  - `deleteRole`, and a role update that removes the `org` level, count each person once, pending invites included, and are refused with 409 while a pending invite carries the role; the count in the message is the people who hold the role plus the pending invites that carry it.

  **Organization and permissions**

  - `getOrganization`, `GET /api/organizations/current`: the organization the request acts in, as `id`, `name`, `slug` and `createdAt`, for any active member, API key or app token. `updateOrganization` returns the organization as `getOrganization` reads it.
  - `getMyPermissions`, `GET /api/access/permissions`, has `orgUserId`, the caller's org user id, next to `orgRole`, `isOwner`, `org` and `content`.
  - `createOrganization`, `updateOrganization`, `createPlatformOrganization` and `getPlatformOrganization` declare `createdAt` as a date-time; the value sent is unchanged.
  - `@headless-lms/core/schemas` exports `personListItemSchema`, `personDetailSchema`, `peopleQuerySchema`, `peopleSortSchema`, `itemRoleSchema`, `roleHolderListItemSchema`, `roleHoldersQuerySchema`, `roleDetailSchema`, `rolesQuerySchema`, `organizationDetailSchema` and `viewerPermissionsSchema`, with their types in `@headless-lms/core/types`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - A person's progress, the course, event and community analytics and the overview are each read in one SQL statement. Progress counts an activity unless its settings say `published: false`, and the percent is completed published activities over all published activities, rounded and capped at 100, everywhere it appears: a course's `progress`, a person's progress, course analytics, the course learner list and `avgProgress` on a person.

  - `getCourseProgress`, `GET /api/member/courses/{courseId}/progress`: the caller's own progress. `courseId`, `totalActivities`, `completedActivities`, `progress`, `startedAt`, `lastActivityAt`, `completedAt` and `activities`, one entry per published activity in course order with `activityId`, `moduleId`, `status` (`not-started`, `in-progress` or `completed`), `startedAt`, `completedAt` and `position` (what the player last reported, or null). A caller who holds `courses:read` on the course gets it whatever its status; anyone else only while it is published and an active grant opens it. 404 otherwise.
  - `getPersonProgress`, `GET /api/organizations/people/{orgUserId}/progress`: needs `people:read`. `orgUserId`, `enrolled`, `started`, `completed`, `avgProgress` and `courses`, one row per course an active grant opens to the person, by title: `courseId`, `title`, `totalActivities`, `completedActivities`, `progress`, `startedAt`, `lastActivityAt`, `completedAt`. 404 for a person the organization does not have.
  - `getCourseAnalytics`, `GET /api/courses/{courseId}/analytics`: needs `progress:read` on the course. `courseId`, `enrolled` (people an active grant opens the course to, each once), `started`, `completed`, `avgProgress` and `activities` (one entry per published activity in course order: `activityId`, `title`, `moduleId`, `moduleTitle`, `started`, `completed`).
  - `getEventAnalytics`, `GET /api/events/{eventId}/analytics`: `eventId`, `attendees`, `bySource` (`self`, `manual`, `automation`, `bundle`), `revoked` and `grantsOverTime` (`date`, `count`). `capacity` is gone; read `settings.capacity` on the event.
  - `getOverview`, `GET /api/overview`: `publishedCourses`, `draftCourses`, `peopleWithAccess` (people an active grant opens at least one content item to, each once), `grantsExpiringSoon` (active grants that expire within 14 days) and `upcomingEvents` (published events that have not ended).
  - `getCommunityAnalytics`, `GET /api/communities/{communityId}/analytics`: needs `communities:moderate` on the community. `communityId`, `memberCount` (the members as `listCommunityMembers` counts them), `activeMembers` (people who wrote a post, comment or message in the last 30 days), `messagesSent`, `flagsRaised`, `flagsResolved`, `lapsedGrantHolders` (people a grant that opens the community expired for in the last 30 days, each once) and `renewedGrantHolders` (of those, the people who hold an active grant that opens it now). Per-post comment counts are on each post.
  - `@headless-lms/core/schemas` exports `activityProgressStatusSchema`, `activityProgressSchema`, `courseProgressSchema`, `personCourseProgressSchema`, `personProgressSchema`, `courseActivityEngagementSchema`, `courseAnalyticsSchema`, `overviewSchema` and `communityAnalyticsSchema`, with their types in `@headless-lms/core/types`. `eventAnalyticsSchema` has `eventId` and no `capacity`. `EntitlementsQueries` has `getEventAnalytics`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e) Thanks [@mdwt](https://github.com/mdwt)! - Every operation has one URL, keyed by its own resource. The routes below were added, moved, renamed or removed; a route not named here is unchanged.

  **Content**

  - Added `GET /api/activities/{activityId}` (`getActivity`, was `GET /api/courses/{courseId}/activities/{activityId}`), `PATCH` and `DELETE /api/activities/{activityId}` (`updateActivity`, `deleteActivity`, were under `/api/courses/{courseId}/modules/{moduleId}/activities/{activityId}`), `POST /api/modules/{moduleId}/activities` (`createActivity`) and `POST /api/modules/{moduleId}/activities/reorder` (`reorderActivities`, both were under `/api/courses/{courseId}/modules/{moduleId}`), `PATCH` and `DELETE /api/modules/{moduleId}` (`updateModule`, `deleteModule`, were `/api/courses/{courseId}/modules/{moduleId}`). `GET /api/courses/{courseId}/modules`, `GET /api/courses/{courseId}/activities`, `POST /api/courses/{courseId}/modules` and `POST /api/courses/{courseId}/modules/reorder` stay.
  - `getCourse`, `updateCourse` and `deleteCourse` are at `/api/courses/{courseId}` (was `{id}`).
  - Removed: `listMemberCourses` (`GET /api/member/courses`; use `listCourses` with `granted=true`), `getMemberCourse` (`GET /api/member/courses/{courseId}`; use `getCourse`), `listMemberModules` and `listMemberActivities` (`GET /api/member/courses/{courseId}/modules` and `/activities`; use `listModules` and `listActivities`), `listMemberDownloads` (`GET /api/member/downloads`; use `listDownloads` with `granted=true`), `getMemberDownload` (`GET /api/member/downloads/{downloadId}`; use `getDownload`), `listActivityOutline` (`GET /api/courses/{courseId}/activity-outline`; `listModules` carries each activity's title and published flag), `listActivityAssets` (`GET /api/courses/{courseId}/activity-assets`; each activity carries its `files`), `listDownloadAssets` (`GET /api/downloads/{downloadId}/assets`; `getDownload` carries the files), `listBundleItems` (`GET /api/bundles/{bundleId}/items`; `getBundle` and `listBundles` carry the items), `updateCourseSettings` (`PATCH /api/courses/{id}/settings`; send `settings` to `updateCourse`).

  **Events**

  - `getEventCalendar` is `GET /api/events/{eventId}/calendar` (was `GET /api/member/events/{eventId}/calendar`).
  - Removed: `listMemberEvents` (`GET /api/member/events`) and `getMemberEvent` (`GET /api/member/events/{eventId}`; use `listEvents` and `getEvent`), `listEventAssets` (`GET /api/events/{eventId}/assets`; the files are on `getEvent`), `addEventAttendee` (`POST /api/events/{eventId}/attendees`) and `registerForEvent` (`POST /api/member/events/{eventId}/register`; use `grantEntitlement` with the event id as `contentId`), `removeEventAttendee` (`DELETE /api/events/{eventId}/attendees/{orgUserId}`) and `cancelEventRegistration` (`POST /api/member/events/{eventId}/unregister`; use `revokeEntitlement` with the event id as `contentId`), and the `/api/member/events` copies of the event commands: `createMemberEvent`, `updateMemberEvent`, `cancelMemberEvent`, `deleteMemberEvent`, `listMemberEventAssets`, `addMemberEventAsset`, `reorderMemberEventAssets`, `renameMemberEventAsset`, `removeMemberEventAsset`, `listMemberEventAttendees`, `addMemberEventAttendee`, `removeMemberEventAttendee`. The `/api/events` routes serve them.

  **Communities and spaces**

  - Added `GET /api/communities/{communityId}/spaces` (`listSpaces`, was `listCommunitySpaces`), `GET /api/spaces/{spaceId}` (`getSpace`, was `GET /api/communities/{communityId}/spaces/{spaceId}`), `GET /api/communities/{communityId}/members` (`listCommunityMembers`, reshaped) and `GET /api/communities/{communityId}/flags` (`listFlags`).
  - `updateSpace` and `deleteSpace` are `PATCH` and `DELETE /api/spaces/{spaceId}`; `setSpaceTopics` is `PUT /api/spaces/{spaceId}/topics`; `addSpaceLink`, `removeSpaceLink` and `reorderSpaceLinks` are `POST /api/spaces/{spaceId}/links`, `DELETE /api/spaces/{spaceId}/links/{linkId}` and `PUT /api/spaces/{spaceId}/links/order` (all were under `/api/communities/{communityId}/spaces/{spaceId}`). `setSpaceSubscription` is `PUT /api/spaces/{spaceId}/subscription` (was `/api/member/spaces/{spaceId}/subscription`). `createSpace` and `reorderSpaces` stay under `/api/communities/{communityId}/spaces`.
  - The space member routes are keyed by the space: `GET /api/spaces/{spaceId}/members` (`listSpaceMembers`), `POST /api/spaces/{spaceId}/members` (`addSpaceMember`), `POST /api/spaces/{spaceId}/invites` (`inviteSpaceMember`), `POST /api/spaces/{spaceId}/members/{orgUserId}/approve`, `/decline` and `/remove` (`approveSpaceRequest`, `declineSpaceRequest`, `removeSpaceMember`), `POST /api/spaces/{spaceId}/requests` (`requestSpaceMembership`), `/accept` (`acceptSpaceInvite`), `/refuse` (`refuseSpaceInvite`) and `/departure` (`leaveSpace`). They were under `/api/member/communities/{communityId}/spaces/{spaceId}`, and their `/api/communities/{communityId}/spaces/{spaceId}` copies `listCommunitySpaceMembers`, `addCommunitySpaceMember`, `inviteCommunitySpaceMember`, `approveCommunitySpaceRequest`, `declineCommunitySpaceRequest` and `removeCommunitySpaceMember` are removed.
  - Removed: `listCommunitySpaceRoster` (`GET /api/communities/{communityId}/spaces/{spaceId}/roster`; use `listSpaceMembers`), `getMemberCommunityDirectory` (`GET /api/member/communities/{communityId}/directory`; use `listCommunityMembers`), `getMemberCommunityHome` (`GET /api/member/communities/{communityId}/home`) and `getMemberSpace` (`GET /api/member/communities/{communityId}/spaces/{spaceId}`; use `getCommunity`, `listSpaces` and `getSpace`), `publishCommunity` (`POST /api/communities/{communityId}/publish`), `unpublishCommunity` (`POST /api/communities/{communityId}/unpublish`) and `patchCommunitySettings` (`PATCH /api/communities/{communityId}/settings`; send `status` or `settings` to `updateCommunity`), `getCommunityQueue` (`GET /api/communities/{communityId}/queue`), `getCommunitySpaceQueue` (`GET /api/communities/{communityId}/spaces/{spaceId}/queue`) and `getSpaceQueue` (`GET /api/member/communities/{communityId}/spaces/{spaceId}/queue`; use `listPosts` with `status=pending` or `flagged=true`, and `listFlags`), `getCommunityMessageQueue` (`GET /api/communities/{communityId}/message-queue`) and `getMemberMessageQueue` (`GET /api/member/communities/{communityId}/message-queue`; use `listFlags` with `type=message`).

  **Posts**

  - Added `GET /api/communities/{communityId}/posts` (`listPosts`).
  - `createPost` is `POST /api/communities/{communityId}/posts` with `spaceId` in the body (was `POST /api/member/communities/{communityId}/spaces/{spaceId}/posts`).
  - Every operation on one post is under `/api/posts/{postId}` (was `/api/member/posts/{postId}`): `getPost` (`GET`), `updatePost` (`PATCH`), `submitPost`, `schedulePost`, `unschedulePost`, `pinPost`, `unpinPost`, `approvePost`, `removePost`, `restorePost` (`POST /submit`, `/schedule`, `/unschedule`, `/pin`, `/unpin`, `/approve`, `/remove`, `/restore`), `closePostComments` and `openPostComments` (`POST /comments/close`, `/comments/open`), `setPostReactionPolicy` (`PUT /reaction-policy`, was `PUT /reactions`), `setPostReaction` and `clearPostReaction` (`PUT` and `DELETE /reaction`), `setPostSubscription` (`PUT /subscription`), `bookmarkPost` and `unbookmarkPost` (`POST` and `DELETE /bookmark`), `flagPost` (`POST /flags`), `resolvePostFlags` (`POST /flags/resolve`), `listPostComments` (`GET /comments`) and `createPostComment` (`POST /comments`).
  - Removed: `approveCommunityPost`, `removeCommunityPost`, `restoreCommunityPost` and `resolveCommunityPostFlags` under `/api/communities/{communityId}/posts/{postId}` (use `approvePost`, `removePost`, `restorePost` and `resolvePostFlags`), `getMemberFeed` (`GET /api/member/communities/{communityId}/feed`; use `listPosts` with `status=published`), `getSpaceFeed` (`GET /api/member/communities/{communityId}/spaces/{spaceId}/feed`; use `listPosts` with `status=published`, `spaceId` and `topicId`), `listOwnPosts` (`GET /api/member/communities/{communityId}/own-posts`; use `listPosts` with `author=me` and `sort=-createdAt`), `listBookmarkedPosts` (`GET /api/member/communities/{communityId}/bookmarks`; use `listPosts` with `bookmarked=true` and `sort=-bookmarkedAt`).

  **Comments**

  - Added `GET /api/activities/{activityId}/comments` (`listActivityComments`, was `GET /api/member/activities/{activityId}/comments`), `POST /api/activities/{activityId}/comments` (`createActivityComment`, was `postComment` at `POST /api/member/activities/{activityId}/comments`), `POST /api/comments/{commentId}/approve` (`approveComment`), `POST /api/comments/{commentId}/restore` (`restoreComment`) and `POST /api/comments/{commentId}/remove` (`removeComment`).
  - Under `/api/comments/{commentId}` (were under `/api/member/comments/{commentId}`): `editComment` (`PATCH`), `setCommentReaction` and `clearCommentReaction` (`PUT` and `DELETE /reaction`), `flagComment` (`POST /flags`, was `reportComment` at `POST /reports`) and `resolveCommentFlags` (`POST /flags/resolve`).
  - Removed: `deleteComment` (`DELETE /api/member/comments/{commentId}`) and `moderateRemoveComment` (`DELETE /api/comments/{commentId}`; use `removeComment`), `publishComment` (`PATCH /api/comments/{commentId}` with a status), `approveMemberComment` and `restoreMemberComment` (`POST /api/member/comments/{commentId}/approve` and `/restore`; use `approveComment` and `restoreComment`), `dismissCommentReports` (`DELETE /api/comments/{commentId}/reports`; use `resolveCommentFlags`), `replyToComment` (`POST /api/comments/{commentId}/replies`; create a comment with `parentId`), `removeCommunityComment`, `restoreCommunityComment` and `resolveCommunityCommentFlags` under `/api/communities/{communityId}/comments/{commentId}`.

  **Chats**

  - Added `GET /api/communities/{communityId}/chats` (`listChats`, was `listMemberChats` at `GET /api/member/communities/{communityId}/chats`), `GET /api/chats/{chatId}` (`getChat`, was `getMemberChat` at `GET /api/member/chats/{chatId}`), `GET /api/chats/{chatId}/messages` (`listMessages`, was `listChatMessages` at `GET /api/member/chats/{chatId}/messages`) and `GET /api/communities/{communityId}/chats/events` (`streamChatEvents`, was `streamMemberChatEvents` at `GET /api/member/communities/{communityId}/chats/events`).
  - `startDirectChat` and `startGroupChat` are `POST /api/communities/{communityId}/chats/direct` and `/group` (were `POST /api/member/chats/direct` and `/group`); the community is in the path and no longer in the body.
  - Under `/api/chats/{chatId}` (were under `/api/member/chats/{chatId}`): `addChatParticipant` (`POST /participants`), `acceptChat` (`POST /accept`), `leaveChat` (`POST /leave`), `sendChatTyping` (`POST /typing`), `sendChatMessage` (`POST /messages`), `markChatRead` (`POST /read`), `setChatSubscription` (`PUT /subscription`), `lockChat` and `unlockChat` (`POST /lock`, `/unlock`).
  - Under `/api/messages/{messageId}` (were under `/api/member/messages/{messageId}`): `editChatMessage` (`PATCH`), `deleteChatMessage` (`DELETE`), `setMessageReaction` and `clearMessageReaction` (`PUT` and `DELETE /reaction`), `flagMessage` (`POST /flags`), `resolveMessageFlags` (`POST /flags/resolve`).
  - `blockMember` and `unblockMember` are `PUT` and `DELETE /api/communities/{communityId}/blocks/{orgUserId}` (were under `/api/member`).
  - Removed: `lockCommunityChat`, `unlockCommunityChat` (`POST /api/communities/{communityId}/chats/{chatId}/lock`, `/unlock`) and `resolveCommunityMessageFlags` (`POST /api/communities/{communityId}/messages/{messageId}/flags/resolve`), `getMemberChatUnread` (`GET /api/member/communities/{communityId}/chats/unread`; read `unread` and `requests` from a page of `listChats` or from the stream), `getMemberDirectChat` (`GET /api/member/communities/{communityId}/chats/direct/{orgUserId}`; call `listChats` with `with=<orgUserId>`).

  **People, roles and the organization**

  - Added `GET /api/organizations/people` (`listPeople`, was `listTeam`), `GET /api/organizations/people/{orgUserId}` (`getPerson`), `GET /api/organizations/content/{contentId}/roles` (`listRoleHolders`, was `listRolesOn`), `GET /api/organizations/current` (`getOrganization`) and `GET /api/organizations/people/{orgUserId}/progress` (`getPersonProgress`).
  - Removed: `listStudents` (`GET /api/students`; use `listPeople` with `orgRole=member`), `getStudent` (`GET /api/students/{id}`; use `getPerson`), `getStudentAnalytics` (`GET /api/students/{id}/analytics`; use `getPersonProgress`), `listPersonRoles` (`GET /api/organizations/people/{orgUserId}/roles`; `getPerson` carries the roles), `getMemberViewer` (`GET /api/member/viewer`; use `getMyPermissions`), `getMemberOrg` (`GET /api/member/org`; use `getOrganization`), `listApiKeyRoles` (`GET /api/access/api-keys/roles`; use `listRoles` with `grantable=true`).
  - `deleteApiKey` is `DELETE /api/access/api-keys/{apiKeyId}` (was `{id}`).

  **Entitlements, progress and reporting**

  - Added `GET /api/entitlements/series` (`listEnrollmentSeries`) and `GET /api/member/courses/{courseId}/progress` (`getCourseProgress`, was `getMemberCourseProgress`).
  - `getCourseAnalytics` (`GET /api/courses/{courseId}/analytics`, was `{id}`) is tagged `Progress` and `listCourseLearners` (`GET /api/courses/{courseId}/learners`) is tagged `Entitlements`; the SDK serves them from those groups in place of `Reporting`.
  - Removed: `getEnrollmentSeries` (`GET /api/overview/enrollments`) and `getCourseEnrollmentSeries` (`GET /api/courses/{id}/analytics/enrollments`; use `listEnrollmentSeries`, with `contentId` for one item).

  **Automations, integrations and assets**

  - Added `GET /api/automations/runs/{runId}` (`getAutomationRun`). `rerunAutomationRun` is `POST /api/automations/runs/{runId}/rerun` (was `POST /api/automations/{id}/runs/{runId}/rerun`).
  - `getAutomation`, `updateAutomation`, `deleteAutomation` and `listAutomationRuns` are at `/api/automations/{automationId}`; `getWebhook`, `updateWebhook`, `deleteWebhook`, `getWebhookSecret` and `rotateWebhookSecret` at `/api/automations/webhooks/{webhookId}`; `getConnection`, `configureConnection`, `reconnectIntegration`, `invokeConnectionAction` and `disconnectIntegration` at `/api/integrations/{integrationId}`; `getAsset`, `confirmAsset` and `deleteAsset` at `/api/assets/{assetId}` (all were `{id}`).
  - `requestUpload` is `POST /api/assets` (was `POST /api/uploads`).
  - Removed: `requestMemberUpload` (`POST /api/member/uploads`; use `requestUpload` with `source: member`), `finalizeMemberUpload` (`POST /api/member/uploads/{id}/finalize`; use `confirmAsset`), `deleteMemberUpload` (`DELETE /api/member/uploads/{id}`; use `deleteAsset`), `getDefaultNotificationCategories` (`GET /api/notification-categories/defaults`).

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`7b45959`](https://github.com/mdwt/headless-lms/commit/7b459591d7333e9b764fb849f2d7e1f49bdd5fca) Thanks [@mdwt](https://github.com/mdwt)! - `listAutomationTriggers`, `GET /api/automations/triggers`: each trigger has `emailTemplates`, the `sendEmail` templates a workflow on that event can send. A workflow on several triggers can send only the templates every one of them lists; `createAutomation` and `updateAutomation` refuse any other with 400. The `list_automation_triggers` MCP tool returns the same field.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`91c27b7`](https://github.com/mdwt/headless-lms/commit/91c27b70835cfd2af4b5a24f37b264681a94bd13) Thanks [@mdwt](https://github.com/mdwt)! - An integration can check the secrets it is connected with: `Integration.verifySecrets(secrets)` returns a `Validation`. `connectIntegration` (`POST /api/integrations`) and `reconnectIntegration` (`POST /api/integrations/{integrationId}/reconnect`) answer 400 with the reason when it refuses them, and store nothing. The Slack integration checks the bot token with Slack's `auth.test`.

### Patch Changes

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`cf56060`](https://github.com/mdwt/headless-lms/commit/cf56060f05ef83c7785e54054ada9a2e5b679d3c) Thanks [@mdwt](https://github.com/mdwt)! - The OpenAPI spec declares the 200 response of `getEventCalendar` (`GET /api/events/{eventId}/calendar`) as `text/calendar`, the media type the route sends, instead of `application/json`.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`a120c49`](https://github.com/mdwt/headless-lms/commit/a120c498e32b353b4c55fba73377aaa06d6aa542) Thanks [@mdwt](https://github.com/mdwt)! - A path parameter over 100 characters and a path with malformed percent-encoding answer 400 `{ "error": "bad_request", "message": … }` with an `x-request-id` header, and the refusal is logged with the request id. They answered 414 and 400 with Fastify's own body (`code` `FST_ERR_MAX_PARAM_LENGTH` or `FST_ERR_BAD_URL`, `statusCode` and the raw path), without a request id or a log line.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`9116702`](https://github.com/mdwt/headless-lms/commit/9116702680599f736278811a42a1be2e25c993b9) Thanks [@mdwt](https://github.com/mdwt)! - The description of `getCommunity` no longer names a `member` field; the community read returns `memberCount` and `spaceCount`, and has had no `member` field since it was dropped.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`9c0ef2a`](https://github.com/mdwt/headless-lms/commit/9c0ef2ac537ce0122c2d23d14a8414e58ba669a7) Thanks [@mdwt](https://github.com/mdwt)! - The `listCourseLearners` row schema bounds `progress` to 0–100 and `totalActivities` and `completedActivities` to 0 and up, as `getCourseProgress` does.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`84f3878`](https://github.com/mdwt/headless-lms/commit/84f3878b3d7fa75197210aa666b076fbcc9103c3) Thanks [@mdwt](https://github.com/mdwt)! - The notification category shape read and written by `getOrgNotificationCategories`, `replaceOrgNotificationCategories`, `getCommunityNotificationCategories` and `replaceCommunityNotificationCategories` now describes each field: `key`, `covers` (`type`, `reasons`), `channels` (`default`, `locked`), `perSpace` and `spaceDefaults`. The shape itself is unchanged. `replaceCommunityNotificationCategories` now lists every 422 case, including a type that is not a notification type and a category that offers no channel, and `resetCommunityNotificationCategories` states that it answers 204 when no list is stored.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`b5edfc8`](https://github.com/mdwt/headless-lms/commit/b5edfc829cc947be6df92b28569b632e12846e58) Thanks [@mdwt](https://github.com/mdwt)! - `page`, `pageSize` and `days` refuse a boolean. An MCP tool called with `"page": true` or `"days": true` answered as if 1 had been sent; it now answers invalid input without running, and a query string such as `?page=true` or `?page=` answers 400 `querystring.page: must be a number`. A number in a query string, such as `?page=2`, and a JSON number are read as before.

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`62b0918`](https://github.com/mdwt/headless-lms/commit/62b0918f8f1ecb9881b84356b8999df4a5af33a0) Thanks [@mdwt](https://github.com/mdwt)! - Input, error and logging fixes found while verifying the discussion and community endpoints.

  - A NUL character (U+0000) in a path parameter, a query parameter or the body answers 400 `validation`, naming the parameter (`body.title: must not contain the NUL character`). It used to reach the database and answer 500.
  - A failed read is logged as a `DbQueryError` with the SQL and the database message, without the bind parameters, as a failed write already was.
  - A command sent twice at the same time changes the item once and emits its event once: `approvePost`, `removePost` and `restorePost`, `approveComment`, `removeComment` and `restoreComment`, `deleteChatMessage` and `acceptChat` answer the loser as they answer a repeat (409, or 403 for `approveComment`); `leaveChat` answers 403; `pinPost`, `unpinPost`, `closePostComments`, `openPostComments`, `setPostReactionPolicy`, `lockChat`, `unlockChat` and an `editChatMessage` with the same text change nothing for the loser. `DiscussionRepository.updatePostIf` takes `pinned`, `commentsClosed` and `reactionsEnabled` in its guard; `updateComment`, `updateChat` and `updateMessage` take an optional guard; `markLeftChat` returns whether the person was still in the chat.
  - The descriptions of `inviteSpaceMember`, `addSpaceMember`, `approveSpaceRequest`, `declineSpaceRequest` and `removeSpaceMember` say they answer 404 for a `by_invite` space the caller cannot open. The flag reason of `flagPost` and `flagMessage` reads "Why it needs a moderator."

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`80a7f17`](https://github.com/mdwt/headless-lms/commit/80a7f17a7df18188648abdd11531fb9c0cf5e7d4) Thanks [@mdwt](https://github.com/mdwt)! - Fixes found by the end-to-end verification of the people, access, assets, automations, integrations and member routes.

  - `listEntitlements` declares its 404, answered when `contentId` names an item of a type the caller holds no people permission for.
  - `resetRole` answers 404 for a key the organization has no role with, as its description says; it answered 409 "Only a deployment role can be reset".
  - `listPeople`, `listEntitlements`, `listEnrollmentSeries`, `listAutomations`, `listAutomationRuns`, `listWebhooks`, `listAssets`, `getPlatformOrganization` and `resendInvite` answer 400 for a query parameter they do not declare, as the notification list already did. A misspelt filter was ignored and the unfiltered list returned.
  - The `people:read` description names what it opens on the people reads: each person's grant count, average course progress and last activity, the exact `email` lookup, the `withoutAccessTo` filter and a person's progress across courses.
  - Each log line of a request carries `reqId` once. Lines logged through the request's own logger carried it twice, as two keys of one JSON object.
  - `createOrganization` returns the organization as `getOrganization` reads it; its `createdAt` was the authentication record's, a few milliseconds off.
  - The `createOrganization` and `acceptInvite` descriptions say that the session cookie's five-minute cache still names the previous organization, and how to refresh it.
  - `invokeConnectionAction` answers 400 `invalid_input`, naming the fields, when the input does not fit the action's input schema; it answered 502 as if the integration's service had failed. A failure of the integration's service is 502 `action_failed`, which the spec now declares and describes.
  - `markMemberNotificationRead` and `markAllMemberNotificationsRead` log each read mark at info; the first logged nothing and the second only at debug.

- Updated dependencies [[`019dd2c`](https://github.com/mdwt/headless-lms/commit/019dd2c6588e7f062f726ee084e6987dcade920e), [`fff613b`](https://github.com/mdwt/headless-lms/commit/fff613b56478b22a065eda1547a1f4a5377461d9), [`68fee46`](https://github.com/mdwt/headless-lms/commit/68fee4697eee11ca00441da7fbcb1f72e0ef31a3), [`28c1b75`](https://github.com/mdwt/headless-lms/commit/28c1b75d0bc4e4f9d29d23fbb499066e281dd12a), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`2748d13`](https://github.com/mdwt/headless-lms/commit/2748d13e214a3a0a6c9335719bd09a8773371eba), [`3223f65`](https://github.com/mdwt/headless-lms/commit/3223f655e3e8b5612b33a6aa11e9f0882527e503), [`9c0ef2a`](https://github.com/mdwt/headless-lms/commit/9c0ef2ac537ce0122c2d23d14a8414e58ba669a7), [`9a4f7db`](https://github.com/mdwt/headless-lms/commit/9a4f7dbfc0ea24eb3d420a4ff881ac3b87f058ac), [`84f3878`](https://github.com/mdwt/headless-lms/commit/84f3878b3d7fa75197210aa666b076fbcc9103c3), [`99846d1`](https://github.com/mdwt/headless-lms/commit/99846d1b97b5b679d8b64d32181cfad2bf2f5f7d), [`ef1a385`](https://github.com/mdwt/headless-lms/commit/ef1a3850f2e8aaf7b605ebeaaa6e8c8480310498), [`dc4d750`](https://github.com/mdwt/headless-lms/commit/dc4d75068a47ab47165c854701afbaaf2c477dde), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`51b3320`](https://github.com/mdwt/headless-lms/commit/51b33208ef38d31154a9bd46768d17365085a13e), [`a62862c`](https://github.com/mdwt/headless-lms/commit/a62862cdc769f6ebb4fa78260e1b732134cff497), [`bc61bc0`](https://github.com/mdwt/headless-lms/commit/bc61bc0131b32c0a7700751bba9d1f1be42e6956), [`7b45959`](https://github.com/mdwt/headless-lms/commit/7b459591d7333e9b764fb849f2d7e1f49bdd5fca), [`62b0918`](https://github.com/mdwt/headless-lms/commit/62b0918f8f1ecb9881b84356b8999df4a5af33a0), [`91c27b7`](https://github.com/mdwt/headless-lms/commit/91c27b70835cfd2af4b5a24f37b264681a94bd13), [`80a7f17`](https://github.com/mdwt/headless-lms/commit/80a7f17a7df18188648abdd11531fb9c0cf5e7d4), [`8a099a6`](https://github.com/mdwt/headless-lms/commit/8a099a64904620a3f29166103516c0439c7aeaaf)]:
  - @headless-lms/adapter-db@0.10.0
  - @headless-lms/core@0.14.0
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
