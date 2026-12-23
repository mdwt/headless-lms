# @headless-lms/video-upload-mux

Uploads a video from the browser to Mux, for a headless LMS frontend whose deployment sets `VIDEO_HOST=mux`. The server side is `@headless-lms/adapter-video-mux`.

```sh
pnpm add @headless-lms/video-upload-mux
```

```ts
import { upload } from "@headless-lms/video-upload-mux";

await upload(file, ticket, { onProgress });
```

## Ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. This package takes the `chunked-put` ticket:

```ts
{ protocol: "chunked-put", uploadUrl: string, chunkSize: number }
```

The file is sent in order, in PUTs of `chunkSize` bytes, each with a `Content-Range` header, using `XMLHttpRequest`. Each chunk goes on from the last byte Mux reports it holds in the `Range` header of its answer. When the answer to a chunk shows no `Range`, the package takes the chunk as stored and goes on from its end: a browser may not be shown that header, and Mux's own client takes the chunk as stored then. After a failed chunk the package asks Mux how much it holds and resumes from there, or from the first byte when that answer shows no `Range`.

It gives up at the fifth failed attempt; an answer that does not move the upload forward counts as one. The count goes back to zero only when the upload passes the furthest byte it has reached, so after Mux reports fewer bytes than before, failures add up even with successful chunks between them.

## Options

- `onProgress(fraction)`: called while the bytes are sent, with fractions from 0 to 1 that never fall.
- `signal`: aborting it stops the upload and rejects with the signal's reason.

## Errors

- A ticket of another protocol, before any request: `@headless-lms/video-upload-mux uploads with "chunked-put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match`
- A refused upload: `Mux refused the upload (<status>): <response text>`
- A connection lost on the fifth failed attempt: `The upload to Mux lost its connection`
