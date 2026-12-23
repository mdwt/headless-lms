---
"@headless-lms/core": minor
"@headless-lms/sdk": minor
"@headless-lms/adapter-db": minor
"@headless-lms/editor": minor
---

A lesson's files carry a download link. Each entry of an activity's `files` has `downloadUrl`: the link that saves the file under its filename, or null for a video whose host has no file to hand out.

`@headless-lms/editor`: `AssetLink` and `UploadedEditorFile` require `downloadUrl`. Pass it from the activity's `files` and from the uploaded or picked asset, and link a file block to it instead of to `url`, which is an HLS manifest for a video with `delivery: "hls"`.
