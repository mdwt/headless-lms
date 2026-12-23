# @headless-lms/video-upload-bunny

Uploads a video to Bunny Stream from the browser, for a [headless LMS](https://github.com/mdwt/headless-lms) frontend built for a deployment whose `VIDEO_HOST` is `bunny`. The browser creates a [tus](https://tus.io) upload at Bunny's endpoint and sends the bytes to it.

```sh
pnpm add @headless-lms/video-upload-bunny
```

```ts
import { upload } from "@headless-lms/video-upload-bunny";

await upload(file, ticket, { onProgress });
```

## The ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. This package takes the `tus` ticket Bunny Stream issues:

| Field       | Value                                                                      |
| ----------- | -------------------------------------------------------------------------- |
| `protocol`  | `"tus"`                                                                    |
| `create`    | `true`                                                                     |
| `uploadUrl` | Bunny's creation endpoint.                                                 |
| `headers`   | The signature of the upload, sent on every request.                        |
| `metadata`  | Sent when the upload is created.                                           |
| `chunkSize` | The size of each chunk in bytes, or `null` to leave it to `tus-js-client`. |

## Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions from 0 to 1 that never fall, ending at 1.                                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A dropped connection is retried after 0, 1, 3, 5 and 10 seconds, and the upload goes on from where it stopped. No fingerprint of the file is stored, so a later upload of the same file never resumes an earlier asset's link.

## Errors

A ticket Bunny Stream does not issue rejects before any request:

```
@headless-lms/video-upload-bunny uploads with "tus" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

A refused upload rejects with an `Error` holding the status and the response text:

```
Bunny Stream refused the upload (<status>): <text>
```

A connection that gives no answer after the retries rejects with the error of `tus-js-client`.

## Server side

The server side is [`@headless-lms/adapter-video-bunny`](https://github.com/mdwt/headless-lms/tree/main/adapters/video-bunny).
