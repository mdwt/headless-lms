# @headless-lms/editor

## 0.4.0

### Minor Changes

- [#259](https://github.com/mdwt/headless-lms/pull/259) [`79cda5c`](https://github.com/mdwt/headless-lms/commit/79cda5c5898257d2e2ca33c68bcd697152f84fab) Thanks [@mdwt](https://github.com/mdwt)! - A lesson can be saved while its video is still processing, and it plays the video once it is ready, with no second save.

  - **API:** `assetIds` on an activity takes a library video whose `status` is `processing`. A `pending` or `failed` video is still refused with `409`, and so is any other file that is not `ready`. Thumbnails, downloads, events and space images still take only `ready` files.
  - **Reads and SDK:** each of an activity's `files` has a `status`: `processing`, `ready` or `failed`. `url` and `delivery` are now nullable, and null unless the file is `ready`. A processing or failed video used to be left out of `files`, so a frontend of your own has to handle a file without a `url`.
  - **Editor contract:** `AssetLink` and `UploadedEditorFile` have an optional `status`, `percent` and `reason`, and a nullable `url` and `delivery`. A host can resolve `uploadFile` and `pickAsset` with a video that is still processing, and passes the editor a new `assetUrls` when the video moves on. An editor of your own has to show an asset without a `url`.
  - **Core ports:** `libraryAssetsFor` answers for every library file of the organization and gives each one's `status`, where it used to leave out files that are not `ready`.

## 0.3.0

### Minor Changes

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

- [#238](https://github.com/mdwt/headless-lms/pull/238) [`393beee`](https://github.com/mdwt/headless-lms/commit/393beee3f18a11050998bb10b29877d1826e975b) Thanks [@mdwt](https://github.com/mdwt)! - One rejection shape, a pause while offline, and an upload the editor can stop.

  - A failed `upload` rejects with an `UploadError` from every provider's package. Read its `code`, never its message: `upload_refused` (the host answered with a status of 400 or more, held in `status`), `upload_interrupted` (no answer the page could use) or `upload_unsupported` (the ticket is for another provider's package). An aborted `signal` still rejects with its reason.
  - An `UploadError`'s `message` is the package's own sentence and never holds the ticket's upload link, headers or metadata. The library's or the browser's error, or the host's answer, is in `cause`, which can hold the signed link: do not show it or log it where others read it.
  - Cloudflare Stream, Mux and Bunny Stream: a request that fails while the browser reports that it is offline waits for the browser to come back online, or for the `signal`, and then goes on from the offset the host reports. Only failures while online count toward the retry limit.
  - `onProgress` is called with rising values only, and with `1` only when the upload has succeeded. An error it throws neither stops nor fails the upload.
  - The options of the editor contract's `uploadFile` have an optional `signal`. An editor aborts it when the author deletes the block that is uploading; pass it on to your upload.

## 0.2.2

### Patch Changes

- [#141](https://github.com/mdwt/headless-lms/pull/141) [`08c6c39`](https://github.com/mdwt/headless-lms/commit/08c6c39daa1d720fe411daffd0d407bfe1850b2c) Thanks [@mdwt](https://github.com/mdwt)! - The `uploadMedia` prop's description names `POST /api/assets`, the route uploads now use.

## 0.2.1

### Patch Changes

- [#47](https://github.com/mdwt/headless-lms/pull/47) [`0a36e45`](https://github.com/mdwt/headless-lms/commit/0a36e45d43300b9b84468c86e314f95392082fb6) Thanks [@mdwt](https://github.com/mdwt)! - Released alongside the new core, server, database adapter and SDK, so every package in a project can be upgraded to one consistent set.

## 0.2.0

### Minor Changes

- [`f6096c4`](https://github.com/mdwt/headless-lms/commit/f6096c4922e176321639c265a8fb4f4d173dd2dc) Thanks [@mdwt](https://github.com/mdwt)! - These packages are released again, built against the current `@headless-lms/core`.

  - `@headless-lms/editor`: a config stores the asset id of a media node, never its URL. `EditorProps` takes `assetUrls` (the URLs the host's API returned, keyed by asset id) and optional `slots`; `Renderer` takes `assetUrls`; an editor declares `assetIds(config)`. `refreshUrl` is removed from the playback callbacks.
  - `@headless-lms/adapter-email-templates`: templates for events, reactions, mentions, course activities, the post digest, role assignment (replacing `youAreNowAModerator`), forgot password and access granted through a bundle.
  - `@headless-lms/adapter-workflow-hatchet`: each notification delivery runs as an engine task; deliveries and scheduled jobs retry with exponential backoff; one pending run per job key; imports come from the SDK's v1 and rest entry points; Hatchet's log lines go through the API's logger; the worker no longer exits the process before the server closes.
  - `@headless-lms/adapter-storage-s3`: `publish` and `publicUrl` serve public, immutable copies of images under `public/`, from `publicBaseUrl`.
  - `@headless-lms/adapter-email-resend`, `@headless-lms/adapter-email-ses`: a permanent refusal (a 4xx other than 408 and 429) throws `EmailRejectedError`, so it is not retried.

## 0.1.0

### Minor Changes

- 0f137b9: Initial public release
