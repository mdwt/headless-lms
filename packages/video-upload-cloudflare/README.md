# @headless-lms/video-upload-cloudflare

Uploads a video to Cloudflare Stream from the browser, for a [headless LMS](https://github.com/mdwt/headless-lms) frontend built for a deployment whose `VIDEO_HOST` is `cloudflare`. The bytes go with [tus](https://tus.io) to an upload the server has already created.

```sh
pnpm add @headless-lms/video-upload-cloudflare
```

```ts
import { upload } from "@headless-lms/video-upload-cloudflare";

await upload(file, ticket, { onProgress });
```

## The ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. This package takes the `tus` ticket Cloudflare Stream issues:

| Field       | Value                             |
| ----------- | --------------------------------- |
| `protocol`  | `"tus"`                           |
| `create`    | `false`                           |
| `uploadUrl` | The upload the server created.    |
| `headers`   | Sent on every request.            |
| `chunkSize` | The size of each chunk, in bytes. |

No creation request is made.

## Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions that rise, and with 1 only when the upload has succeeded.                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A request that fails without an answer and an answer of 409, 423 or 5xx are retried after 0, 1, 3, 5 and 10 seconds, and the upload goes on from where it stopped. Another refusal rejects at once.

While the browser reports that it is offline (`navigator.onLine` is `false`) the upload pauses: a request that fails then waits for the browser to come back online, and the upload goes on from the byte Cloudflare Stream holds. An outage uses up no retry, so a laptop that loses its network keeps its upload for as long as the page stays open and the ticket's link is valid.

No fingerprint of the file is stored, so a later upload of the same file never resumes an earlier asset's link.

## Errors

A failed upload rejects with an `UploadError`: an `Error` with a `code` and, for a refusal, a `status`. Its type and `UploadErrorCode` are exported beside `upload`. Read the `code`, not the wording.

| `code`               | When                                                                                                                               | What to do                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `upload_refused`     | Cloudflare Stream answered with a status of 400 or more, held in `status`.                                                         | Let the author upload the file again, with a new ticket. A 413 means that the file is too large.                                    |
| `upload_interrupted` | No answer the package can use: a request failed without one and the retries are used up, or an answer below 400 could not be read. | Let the author upload the file again, with a new ticket.                                                                            |
| `upload_unsupported` | The ticket is not one Cloudflare Stream issues. Nothing is sent.                                                                   | Uploading again cannot help. The frontend is built for another provider than the server uses, so tell the person who runs the site. |

The messages:

```
Cloudflare Stream refused the upload (<status>)
Cloudflare Stream gave an answer the upload cannot use (<status>)
The upload to Cloudflare Stream was interrupted
```

An `upload_unsupported` error says which ticket the package was given:

```
@headless-lms/video-upload-cloudflare uploads with "tus" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
@headless-lms/video-upload-cloudflare uploads to a "tus" upload the server created and was given a "tus" ticket that has the browser create the upload: the frontend and the deployment's VIDEO_HOST do not match
```

The `message` is safe to show or log: it never holds the ticket's upload link, headers or metadata. The `cause` can hold the signed upload link. It is the error of `tus-js-client`. Do not send it to a third party, such as an error tracker, and log `code`, `status` and `message` in place of the whole error, because a browser's console prints the `cause` too.

An error thrown by `onProgress` neither stops nor fails the upload. It is passed to `reportError`.

## Server side

The server side is [`@headless-lms/adapter-video-cloudflare`](https://github.com/mdwt/headless-lms/tree/main/adapters/video-cloudflare).
