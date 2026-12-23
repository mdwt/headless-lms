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

What changed in the editor contract:

- `uploadFile` rejects with an `UploadNotReadyError` when the host has the file, or was sent it, and it cannot be used yet. Its `code` is `upload_processing` or `upload_unconfirmed`. Show its `message` and where to find the file, and do not ask for the file again.
