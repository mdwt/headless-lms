# @headless-lms/video-upload-mux

Uploads a video to Mux from the browser, for a [headless LMS](https://github.com/mdwt/headless-lms) frontend built for a deployment whose `VIDEO_HOST` is `mux`. The bytes go in chunks to a direct upload the server has already created.

```sh
pnpm add @headless-lms/video-upload-mux
```

```ts
import { upload } from "@headless-lms/video-upload-mux";

await upload(file, ticket, { onProgress });
```

## The ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. This package takes the `chunked-put` ticket Mux issues:

| Field       | Value                                 |
| ----------- | ------------------------------------- |
| `protocol`  | `"chunked-put"`                       |
| `uploadUrl` | The direct upload the server created. |
| `chunkSize` | The size of each chunk, in bytes.     |

The file is sent in order, in PUTs of `chunkSize` bytes, each with a `Content-Range` header, using `XMLHttpRequest`. Each chunk goes on from the last byte Mux reports it holds in the `Range` header of its answer. When the answer to a chunk shows no `Range`, the package takes the chunk as stored and goes on from its end: a browser may not be shown that header, and Mux's own client takes the chunk as stored then. After a failed chunk the package asks Mux how much it holds and resumes from there, or from the first byte when that answer shows no `Range`.

## Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions that rise, and with 1 only when the upload has succeeded.                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A request that fails without an answer and an answer of 408, 429 or 5xx are retried after 0, 1, 3 and 5 seconds, and so is an answer that does not move the upload forward. The upload gives up at the fifth failed attempt. The count goes back to zero only when the upload passes the furthest byte it has reached, so after Mux reports fewer bytes than before, failures add up even with successful chunks between them.

While the browser reports that it is offline (`navigator.onLine` is `false`) the upload pauses: a request that fails then waits for the browser to come back online, and the upload goes on from the byte Mux holds, or from the first byte when Mux's answer shows no `Range`. An outage uses up no retry, so a laptop that loses its network keeps its upload for as long as the page stays open and the ticket's link is valid.

## Errors

A failed upload rejects with an `UploadError`: an `Error` with a `code` and, for a refusal, a `status`. Its type and `UploadErrorCode` are exported beside `upload`. Read the `code`, not the wording.

| `code`               | When                                                                                                                                                                                                    | What to do                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `upload_refused`     | Mux answered with a status of 400 or more, held in `status`.                                                                                                                                            | Let the author upload the file again, with a new ticket. A 413 means that the file is too large.                                    |
| `upload_interrupted` | No answer the package can use: a request failed without one and the retries are used up, Mux's answers stopped moving the upload forward, or Mux gave an answer below 400 that is no part of an upload. | Let the author upload the file again, with a new ticket.                                                                            |
| `upload_unsupported` | The ticket is not one Mux issues. Nothing is sent.                                                                                                                                                      | Uploading again cannot help. The frontend is built for another provider than the server uses, so tell the person who runs the site. |

The messages:

```
Mux refused the upload (<status>)
Mux gave an answer the upload cannot use (<status>)
The upload to Mux lost its connection
The upload to Mux stopped moving forward
```

An `upload_unsupported` error says which ticket the package was given:

```
@headless-lms/video-upload-mux uploads with "chunked-put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

The `message` is safe to show or log: it never holds the ticket's upload link, headers or metadata. The `cause` can hold the signed upload link. It is the text of Mux's answer, or the browser's error. Do not send it to a third party, such as an error tracker, and log `code`, `status` and `message` in place of the whole error, because a browser's console prints the `cause` too.

An error thrown by `onProgress` neither stops nor fails the upload. It is passed to `reportError`.

## Server side

The server side is [`@headless-lms/adapter-video-mux`](https://github.com/mdwt/headless-lms/tree/main/adapters/video-mux).
