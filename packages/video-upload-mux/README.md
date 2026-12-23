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

The file is sent in order, in PUTs of `chunkSize` bytes, each with a `Content-Range` header, using `XMLHttpRequest`. Each chunk goes on from the last byte Mux reports it holds, and from the first byte when the answer reports none; a chunk is never taken as stored because it was sent. After a failed chunk the package asks Mux how much it holds and resumes from there. It gives up after five failed attempts in a row; an answer that does not move the upload forward counts as one.

## Options

- `onProgress(fraction)`: called while the bytes are sent, with fractions from 0 to 1 that never fall.
- `signal`: aborting it stops the upload and rejects with the signal's reason.

## Errors

- A ticket of another protocol, before any request: `@headless-lms/video-upload-mux uploads with "chunked-put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match`
- A refused upload: `Mux refused the upload (<status>): <response text>`
- A connection that fails five times in a row: `The upload to Mux lost its connection`
