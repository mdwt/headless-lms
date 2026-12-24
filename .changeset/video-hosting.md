---
"@headless-lms/core": minor
"@headless-lms/server": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
"@headless-lms/adapter-defaults": minor
"@headless-lms/editor": minor
"@headless-lms/adapter-video-cloudflare": minor
"@headless-lms/adapter-video-mux": minor
"@headless-lms/adapter-video-bunny": minor
"@headless-lms/adapter-video-mediaconvert": minor
"@headless-lms/video-upload": minor
"@headless-lms/video-upload-cloudflare": minor
"@headless-lms/video-upload-mux": minor
"@headless-lms/video-upload-bunny": minor
"@headless-lms/video-upload-mediaconvert": minor
"@headless-lms/adapter-workflow-hatchet": patch
"create-headless-lms": patch
---

Pluggable video hosting: a `VideoHost` port, a storage host as the default, adapters for Cloudflare Stream, Mux, Bunny Stream and AWS MediaConvert, and a browser upload package per provider.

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
