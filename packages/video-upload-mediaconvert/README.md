# @headless-lms/video-upload-mediaconvert

Uploads a video from the browser to AWS MediaConvert's input storage, for a headless LMS frontend whose deployment sets `VIDEO_HOST=mediaconvert`. The server side is `@headless-lms/adapter-video-mediaconvert`.

```sh
pnpm add @headless-lms/video-upload-mediaconvert
```

```ts
import { upload } from "@headless-lms/video-upload-mediaconvert";

await upload(file, ticket, { onProgress });
```

## Ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. This package takes the `put` ticket:

```ts
{ protocol: "put", uploadUrl: string, headers: Record<string, string> }
```

The file is sent to the presigned link with one PUT. One PUT cannot be resumed: after a failure the file is sent again from the start. The link must be used within `STORAGE_UPLOAD_EXPIRY`.

## Options

- `onProgress(fraction)`: called while the bytes are sent, with fractions from 0 to 1 that never fall.
- `signal`: aborting it stops the upload and rejects with the signal's reason.

## Errors

- A ticket of another protocol, before any request: `@headless-lms/video-upload-mediaconvert uploads with "put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match`
- A refused upload: `AWS MediaConvert refused the upload (<status>): <response text>`
- A failed connection: `The upload to AWS MediaConvert lost its connection`
