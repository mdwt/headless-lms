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
| `onProgress` | Called with fractions from 0 to 1 that never fall, ending at 1.                                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A lost connection and an answer of 408, 429 or 5xx are retried after 0, 1, 3 and 5 seconds, and so is an answer that does not move the upload forward. The upload gives up at the fifth failed attempt. The count goes back to zero only when the upload passes the furthest byte it has reached, so after Mux reports fewer bytes than before, failures add up even with successful chunks between them.

## Errors

A ticket Mux does not issue rejects before any request:

```
@headless-lms/video-upload-mux uploads with "chunked-put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

A refused upload rejects with an `Error` holding the status and the response text:

```
Mux refused the upload (<status>): <text>
```

A connection lost on the fifth failed attempt rejects with:

```
The upload to Mux lost its connection
```

An error thrown by `onProgress` can reject the upload, also when Mux holds every byte. Catch your own errors inside it.

## Server side

The server side is [`@headless-lms/adapter-video-mux`](https://github.com/mdwt/headless-lms/tree/main/adapters/video-mux).
