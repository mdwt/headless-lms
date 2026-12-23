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
| `onProgress` | Called with fractions that rise, and with 1 only when the upload has succeeded.                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A request that fails is not retried, and one PUT cannot be resumed: call `upload` again and the file is sent from the first byte. A request that fails while the browser is offline rejects with `upload_interrupted` at once.

## Errors

A failed upload rejects with an `UploadError`: an `Error` with a `code` and, for a refusal, a `status`. Its type and `UploadErrorCode` are exported beside `upload`. Read the `code`, not the wording.

| `code`               | When                                                                                                    | What to do                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `upload_refused`     | Object storage answered with a status of 400 or more, held in `status`.                                 | Let the author upload the file again, with a new ticket. A link used after it ran out is refused too.                               |
| `upload_interrupted` | The request failed without an answer, it could not be sent, or the answer was below 400 and no success. | Let the author upload the file again, with a new ticket.                                                                            |
| `upload_unsupported` | The ticket is not one AWS MediaConvert issues. Nothing is sent.                                         | Uploading again cannot help. The frontend is built for another provider than the server uses, so tell the person who runs the site. |

The messages:

```
AWS MediaConvert refused the upload (<status>)
AWS MediaConvert gave an answer the upload cannot use (<status>)
The upload to AWS MediaConvert lost its connection
The upload to AWS MediaConvert could not be sent
```

An `upload_unsupported` error says which ticket the package was given:

```
@headless-lms/video-upload-mediaconvert uploads with "put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

The `message` is safe to show or log: it never holds the ticket's upload link, headers or metadata. The `cause` can hold the signed upload link. It is the text of the answer, or the browser's error. Do not send it to a third party, such as an error tracker, and log `code`, `status` and `message` in place of the whole error, because a browser's console prints the `cause` too.

An error thrown by `onProgress` neither stops nor fails the upload. It is passed to `reportError`.

## Server side

The server side is [`@headless-lms/adapter-video-mediaconvert`](https://github.com/mdwt/headless-lms/tree/main/adapters/video-mediaconvert).
