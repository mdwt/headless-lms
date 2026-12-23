# @headless-lms/video-upload-mediaconvert

Uploads a video to the storage bucket AWS MediaConvert reads from, for a [headless LMS](https://github.com/mdwt/headless-lms) frontend built for a deployment whose `VIDEO_HOST` is `mediaconvert`. The bytes go from the browser to a presigned link with one PUT.

```sh
pnpm add @headless-lms/video-upload-mediaconvert
```

```ts
import { upload } from "@headless-lms/video-upload-mediaconvert";

await upload(file, ticket, { onProgress });
```

## The ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. This package takes the `put` ticket AWS MediaConvert issues:

| Field       | Value                             |
| ----------- | --------------------------------- |
| `protocol`  | `"put"`                           |
| `uploadUrl` | The presigned link to the bucket. |
| `headers`   | Sent with the PUT.                |

The upload has to start within the deployment's `STORAGE_UPLOAD_EXPIRY`.

## Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions from 0 to 1 that never fall, ending at 1.                                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A dropped connection is not retried, and one PUT cannot be resumed: call `upload` again and the file is sent from the first byte.

## Errors

A ticket AWS MediaConvert does not issue rejects before any request:

```
@headless-lms/video-upload-mediaconvert uploads with "put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

A refused upload rejects with an `Error` holding the status and the response text:

```
AWS MediaConvert refused the upload (<status>): <text>
```

A connection that gives no answer rejects with:

```
The upload to AWS MediaConvert lost its connection
```

An error thrown by `onProgress` can leave the promise unsettled after the file is stored. Catch your own errors inside it.

## Server side

The server side is [`@headless-lms/adapter-video-mediaconvert`](https://github.com/mdwt/headless-lms/tree/main/adapters/video-mediaconvert).
