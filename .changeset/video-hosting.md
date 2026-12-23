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

What changed in the editor contract:

- `uploadFile` rejects with an `UploadNotReadyError` when the host has the file, or was sent it, and it cannot be used yet. Its `code` is `upload_processing` or `upload_unconfirmed`. Show its `message` and where to find the file, and do not ask for the file again.
- `AssetUrls` values are `{ url, delivery }`, no longer strings.
- `UploadedEditorFile` has a required `delivery` (`file` or `hls`): what `uploadFile` and `pickAsset` resolve with must carry it.
- The options of `uploadFile` have a required `kind`, and an optional `onStage` beside `onProgress`.

What changed in a project `create-headless-lms` scaffolds:

- `DELIVERY_URL_EXPIRY` must be an integer from 1 to 604800. Any other value stops startup, and the message names the variable.

What changed for an installation with its own container or database adapter:

- `AssetsServiceImpl` takes `hosts` (the video hosts), `activeHost` (the id of the one new library videos go to), `uses` and `scheduler`.
- `createAssetLinks` takes a third argument, `{ hosts, logger? }`.
- `ProgressServiceImpl` takes `scheduler`.
- `OrganizationServiceImpl` takes `videos`, the assets service's `LibraryVideos`. Deleting an organization reads its library videos first and schedules the job `assets.videos.remove`, which removes them at their hosts.
- `AssetsRepository` has thirteen new methods: `libraryVideos`, `hostCounts`, `markChecked`, `startProcessing`, `raisePercent`, `replaceKey`, `markVideoReady`, `markFailed`, `expireUpload`, `dueVideos`, `findByHostKey`, `videoUsageByOrg` and `insertUsageReport`. `delete` returns the deleted asset, or null, in place of a boolean.
- `ProgressRepository` has three new methods: `findById`, `readMedia` and `saveMedia`.
