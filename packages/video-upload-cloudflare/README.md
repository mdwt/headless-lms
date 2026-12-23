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
| `onProgress` | Called with fractions from 0 to 1 that never fall, ending at 1.                                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A dropped connection is retried after 0, 1, 3, 5 and 10 seconds, and the upload goes on from where it stopped. While the browser reports that it is offline (`navigator.onLine` is `false`) nothing is retried: the upload rejects at once. No fingerprint of the file is stored, so a later upload of the same file never resumes an earlier asset's link.

## Errors

A ticket Cloudflare Stream does not issue rejects before any request:

```
@headless-lms/video-upload-cloudflare uploads with "tus" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

A ticket with `create: true` rejects in the same way:

```
@headless-lms/video-upload-cloudflare uploads to a "tus" upload the server created and was given a "tus" ticket that has the browser create the upload: the frontend and the deployment's VIDEO_HOST do not match
```

A refused upload rejects with an `Error` holding the status and the response text:

```
Cloudflare Stream refused the upload (<status>): <text>
```

A connection that gives no answer rejects with the error of `tus-js-client`, after the retries, or at once while the browser is offline.

An error thrown by `onProgress` does not stop or fail the upload. It is passed to `reportError`.

## Server side

The server side is [`@headless-lms/adapter-video-cloudflare`](https://github.com/mdwt/headless-lms/tree/main/adapters/video-cloudflare).
