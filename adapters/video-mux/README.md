# @headless-lms/adapter-video-mux

Hosts the videos of a [headless LMS](https://github.com/mdwt/headless-lms) on [Mux](https://www.mux.com). One package holds both sides: the server creates each upload, tracks the encoding and signs the playback links, and the browser sends the file in chunks to a Mux direct upload. Learners play the video as HLS. Mux hands out no file, so a video on this host is not downloadable. Delivered seconds per org come from Mux's delivery usage; Mux reports no stored size.

## Entry points

| Import                                   | Runs in   | Exports                                                                                                                                              |
| ---------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@headless-lms/adapter-video-mux/server` | Node.js   | `MuxVideoHost`, which implements the `VideoHost` port of `@headless-lms/core/types`, and the type of its config, `MuxConfig`. See [Server](#server). |
| `@headless-lms/adapter-video-mux/client` | A browser | `upload` and its types. See [Browser upload](#browser-upload).                                                                                       |

There is no root import: `@headless-lms/adapter-video-mux` alone resolves to nothing.

## Install

```sh
pnpm add @headless-lms/adapter-video-mux
```

Install it in the API's project for the server side, and in each frontend that uploads videos for the browser side.

## Server

The adapter reads no environment itself. The installation's `config.ts` parses env into a `MuxConfig`:

```ts
import type { MuxConfig } from "@headless-lms/adapter-video-mux/server";

export function loadMuxConfig(env: NodeJS.ProcessEnv = process.env): MuxConfig | undefined {
  const required = ["MUX_TOKEN_ID", "MUX_TOKEN_SECRET", "MUX_SIGNING_KEY_ID", "MUX_SIGNING_KEY"];
  const missing = required.filter((name) => !env[name]);
  if (missing.length === required.length) {
    return undefined;
  }
  if (missing.length > 0) {
    throw new Error(`Mux is missing ${missing.join(", ")}`);
  }
  return {
    tokenId: env.MUX_TOKEN_ID!,
    tokenSecret: env.MUX_TOKEN_SECRET!,
    signingKeyId: env.MUX_SIGNING_KEY_ID!,
    signingKey: env.MUX_SIGNING_KEY!,
    ...(env.MUX_CORS_ORIGIN ? { corsOrigin: env.MUX_CORS_ORIGIN } : {}),
    ...(env.MUX_UPLOAD_EXPIRY ? { uploadExpirySeconds: Number(env.MUX_UPLOAD_EXPIRY) } : {}),
    ...(env.MUX_WEBHOOK_SECRET ? { webhookSecret: env.MUX_WEBHOOK_SECRET } : {}),
  };
}
```

`main.ts` constructs the host and passes it to the container:

```ts
import { MuxVideoHost } from "@headless-lms/adapter-video-mux/server";
import { createContainer } from "@headless-lms/server";
import { loadMuxConfig, loadServerConfig } from "./config.js";

const config = loadServerConfig();
const mux = loadMuxConfig();

const container = await createContainer(config, {
  adapters: {
    video: mux && new MuxVideoHost(mux),
  },
});
```

`video` is the active host, the one that takes new uploads. **Keep this host wired while assets remain on it.** After moving to another provider, pass it in `videoHosts` and leave its variables in place. A read of a video whose host is not wired succeeds, but the video comes back without a link: its `url`, `delivery` and `downloadUrl` are null, and lessons, downloads and events leave it out.

## Configuration

| Variable             | Required | Maps to               | Notes                                                                                                       |
| -------------------- | -------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `MUX_TOKEN_ID`       | yes      | `tokenId`             | Access token with read and write on Mux Video.                                                              |
| `MUX_TOKEN_SECRET`   | yes      | `tokenSecret`         | Secret of that token.                                                                                       |
| `MUX_SIGNING_KEY_ID` | yes      | `signingKeyId`        | Id of the signing key.                                                                                      |
| `MUX_SIGNING_KEY`    | yes      | `signingKey`          | The `private_key` of the signing key, a base64-encoded PEM, as returned.                                    |
| `MUX_CORS_ORIGIN`    | no       | `corsOrigin`          | Origin browsers upload from. Default `*`. Mux takes `*` or one origin, never a list.                        |
| `MUX_UPLOAD_EXPIRY`  | no       | `uploadExpirySeconds` | Seconds the upload link stays valid, an integer from 60 to 604800. Default 86400. Startup fails outside it. |
| `MUX_WEBHOOK_SECRET` | no       | `webhookSecret`       | Signing secret of the webhook. Without it the host takes no notifications.                                  |
| `MUX_API_URL`        | no       | `apiBaseUrl`          | Default `https://api.mux.com`.                                                                              |

## Mux setup

1. Create a signing key, once, in the Mux dashboard under Settings, Signing
   Keys. Or call the API with a temporary access token that has the System write
   permission, and delete that token afterwards:

   ```sh
   curl -X POST https://api.mux.com/system/v1/signing-keys \
     -u "$TEMPORARY_TOKEN_ID:$TEMPORARY_TOKEN_SECRET"
   ```

   Set `MUX_SIGNING_KEY_ID` to the key's id (`data.id`) and `MUX_SIGNING_KEY` to
   its base64-encoded private key (`data.private_key`), not a decoded PEM.

2. Create the access token the server runs with, with read and write on Mux
   Video and no System permission, and set `MUX_TOKEN_ID` and
   `MUX_TOKEN_SECRET`.
3. To use notifications, add
   `https://your-api.example.com/api/video-hosts/mux/notifications` as a webhook
   in the Mux dashboard and set `MUX_WEBHOOK_SECRET` to its signing secret.
   Without a webhook the server's refresh job still moves videos forward.

## Browser upload

`upload` sends a video from the page to Mux, in a frontend built for a deployment whose `VIDEO_HOST` is `mux`. It loads none of the server's code or dependencies.

```ts
import { upload } from "@headless-lms/adapter-video-mux/client";

if (ticket.protocol === "put") {
  const response = await fetch(ticket.uploadUrl, {
    method: "PUT",
    headers: ticket.headers,
    body: file,
  });
  if (!response.ok) {
    throw new Error(`Upload failed with ${response.status}`);
  }
} else {
  await upload(file, ticket, { onProgress, signal });
}
```

Give `upload` only a ticket whose `protocol` is not `put`. Images, documents, `asFile` videos and videos for a download or an event get a `put` ticket on every deployment: send those with your own PUT. After the upload, call `POST /api/assets/:assetId/confirm`.

The entry also exports the types `UploadTicket`, `UploadOptions`, `VideoUpload`, `UploadError` and `UploadErrorCode`, from [`@headless-lms/video-upload`](https://www.npmjs.com/package/@headless-lms/video-upload).

### The ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. `upload` takes the `chunked-put` ticket Mux issues:

| Field       | Value                                 |
| ----------- | ------------------------------------- |
| `protocol`  | `"chunked-put"`                       |
| `uploadUrl` | The direct upload the server created. |
| `chunkSize` | The size of each chunk, in bytes.     |

The file is sent in order, in PUTs of `chunkSize` bytes, each with a `Content-Range` header, using `XMLHttpRequest`. Each chunk goes on from the last byte Mux reports it holds in the `Range` header of its answer. When the answer to a chunk shows no `Range`, `upload` takes the chunk as stored and goes on from its end: a browser may not be shown that header, and Mux's own client takes the chunk as stored then. After a failed chunk `upload` asks Mux how much it holds and resumes from there, or from the first byte when that answer shows no `Range`.

### Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions that rise, and with 1 only when the upload has succeeded.                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A request that fails without an answer and an answer of 408, 429 or 5xx are retried after 0, 1, 3 and 5 seconds, and so is an answer that does not move the upload forward. The upload gives up at the fifth failed attempt. The count goes back to zero only when the upload passes the furthest byte it has reached, so after Mux reports fewer bytes than before, failures add up even with successful chunks between them.

While the browser reports that it is offline (`navigator.onLine` is `false`) the upload pauses: a request that fails then waits for the browser to come back online, and the upload goes on from the byte Mux holds, or from the first byte when Mux's answer shows no `Range`. An outage uses up no retry, so a laptop that loses its network keeps its upload for as long as the page stays open and the ticket's link is valid.

### Errors

A failed upload rejects with an `UploadError`: an `Error` with a `code` and, for a refusal, a `status`. Its type and `UploadErrorCode` are exported beside `upload`. Read the `code`, not the wording.

| `code`               | When                                                                                                                                                                                                 | What to do                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `upload_refused`     | Mux answered with a status of 400 or more, held in `status`.                                                                                                                                         | Let the author upload the file again, with a new ticket. A 413 means that the file is too large.                                    |
| `upload_interrupted` | No answer `upload` can use: a request failed without one and the retries are used up, Mux's answers stopped moving the upload forward, or Mux gave an answer below 400 that is no part of an upload. | Let the author upload the file again, with a new ticket.                                                                            |
| `upload_unsupported` | The ticket is not one Mux issues. Nothing is sent.                                                                                                                                                   | Uploading again cannot help. The frontend is built for another provider than the server uses, so tell the person who runs the site. |

The messages:

```
Mux refused the upload (<status>)
Mux gave an answer the upload cannot use (<status>)
The upload to Mux lost its connection
The upload to Mux stopped moving forward
```

An `upload_unsupported` error says which ticket it was given:

```
@headless-lms/adapter-video-mux/client uploads with "chunked-put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

The `message` is safe to show or log: it never holds the ticket's upload link, headers or metadata. The `cause` can hold the signed upload link. It is the text of Mux's answer, or the browser's error. Do not send it to a third party, such as an error tracker, and log `code`, `status` and `message` in place of the whole error, because a browser's console prints the `cause` too.

An error thrown by `onProgress` neither stops nor fails the upload. It is passed to `reportError`.

## Link lifetime

Mux says a playback token should expire later than now plus the length of the
video. Links live for `DELIVERY_URL_EXPIRY`, six hours by default, which covers
this. A deployment that shortens `DELIVERY_URL_EXPIRY` below its longest video
breaks playback of that video.

## Timeouts and second tries

Every request to Mux is given up after 10 seconds. The daily usage run reads the
account's delivery usage page by page and returns within 10 minutes: it starts no
request in the last 10 seconds of that time. When the last page has not been read
by then, the run fails and reports no figure, because every org's sum would be
partial.

Each usage page is tried once more when it fails, and deleting a video is tried
once more after a timeout, a connection that fails, a 5xx or a 429. The second try
waits a second, or after a 429 for the time Mux asks for, up to 5 seconds.

The error of a failed request names the operation: `Mux did not answer in 10 s: <operation>`,
`Mux could not be reached for <operation>: <reason>`, or
`Mux <method> <path> answered <status>: <reason>`.

## Documentation

- [Mux](https://headless-lms.dev/docs/video-hosting/mux): the full setup, limits and cost
- [Video hosting](https://headless-lms.dev/docs/video-hosting): how a video goes from upload to playback on any host
- [Change the video host](https://headless-lms.dev/docs/video-hosting/changing-provider)
