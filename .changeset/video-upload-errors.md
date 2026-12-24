---
"@headless-lms/video-upload": minor
"@headless-lms/adapter-video-cloudflare": minor
"@headless-lms/adapter-video-mux": minor
"@headless-lms/adapter-video-bunny": minor
"@headless-lms/adapter-video-mediaconvert": minor
"@headless-lms/editor": minor
---

One rejection shape, a pause while offline, and an upload the editor can stop.

- A failed `upload` rejects with an `UploadError` from every provider's package. Read its `code`, never its message: `upload_refused` (the host answered with a status of 400 or more, held in `status`), `upload_interrupted` (no answer the page could use) or `upload_unsupported` (the ticket is for another provider's package). An aborted `signal` still rejects with its reason.
- An `UploadError`'s `message` is the package's own sentence and never holds the ticket's upload link, headers or metadata. The library's or the browser's error, or the host's answer, is in `cause`, which can hold the signed link: do not show it or log it where others read it.
- Cloudflare Stream, Mux and Bunny Stream: a request that fails while the browser reports that it is offline waits for the browser to come back online, or for the `signal`, and then goes on from the offset the host reports. Only failures while online count toward the retry limit.
- `onProgress` is called with rising values only, and with `1` only when the upload has succeeded. An error it throws neither stops nor fails the upload.
- The options of the editor contract's `uploadFile` have an optional `signal`. An editor aborts it when the author deletes the block that is uploading; pass it on to your upload.
