# @headless-lms/adapter-video-bunny

Hosts the videos of a [headless LMS](https://github.com/mdwt/headless-lms) on [Bunny Stream](https://bunny.net/stream/). One package holds both sides: the server creates each video, tracks the encoding and signs the playback links, and the browser sends the file straight to Bunny with the [tus](https://tus.io) protocol. Learners play the video as HLS from the library's pull zone, through a link signed for that video's directory. The host has no download, so a video on it is not downloadable.

## Entry points

| Import                                     | Runs in   | Exports                                                                                                                                                              |
| ------------------------------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@headless-lms/adapter-video-bunny/server` | Node.js   | `BunnyStreamVideoHost`, which implements the `VideoHost` port of `@headless-lms/core/types`, and the type of its config, `BunnyStreamConfig`. See [Server](#server). |
| `@headless-lms/adapter-video-bunny/client` | A browser | `upload` and its types. See [Browser upload](#browser-upload).                                                                                                       |

There is no root import: `@headless-lms/adapter-video-bunny` alone resolves to nothing.

## Install

```sh
pnpm add @headless-lms/adapter-video-bunny
```

Install it in the API's project for the server side, and in each frontend that uploads videos for the browser side.

## Server

The adapter reads no environment itself. The installation's `config.ts` parses env into a `BunnyStreamConfig`:

```ts
import type { BunnyStreamConfig } from "@headless-lms/adapter-video-bunny/server";

export function loadBunnyStreamConfig(): BunnyStreamConfig | undefined {
  const names = [
    "BUNNY_STREAM_LIBRARY_ID",
    "BUNNY_STREAM_API_KEY",
    "BUNNY_STREAM_CDN_HOSTNAME",
    "BUNNY_STREAM_TOKEN_KEY",
  ];
  const [libraryId, apiKey, cdnHostname, tokenKey] = names.map((name) => process.env[name] ?? "");
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length === names.length) {
    return undefined;
  }
  if (missing.length > 0) {
    throw new Error(`incomplete Bunny Stream configuration: set ${missing.join(", ")}`);
  }
  const uploadExpiry = process.env.BUNNY_STREAM_UPLOAD_EXPIRY;
  const webhookKey = process.env.BUNNY_STREAM_WEBHOOK_KEY;
  return {
    libraryId: libraryId!,
    apiKey: apiKey!,
    cdnHostname: cdnHostname!,
    tokenKey: tokenKey!,
    ...(uploadExpiry ? { uploadExpirySeconds: Number(uploadExpiry) } : {}),
    ...(webhookKey ? { webhookKey } : {}),
  };
}
```

`main.ts` constructs the host and passes it to the container:

```ts
import { BunnyStreamVideoHost } from "@headless-lms/adapter-video-bunny/server";
import { createContainer } from "@headless-lms/server";
import { loadBunnyStreamConfig, loadServerConfig } from "./config.js";

const config = loadServerConfig();
const bunny = loadBunnyStreamConfig();

const container = await createContainer(config, {
  adapters: {
    video: bunny && new BunnyStreamVideoHost(bunny),
  },
});
```

`video` is the active host, the one that takes new uploads. **Keep this host wired while assets remain on it.** After moving to another provider, pass it in `videoHosts` and leave its variables in place. A read of a video whose host is not wired succeeds, but the video comes back without a link: its `url`, `delivery` and `downloadUrl` are null, and lessons, downloads and events leave it out.

## Configuration

| Variable                     | Required | Maps to               | Notes                                                                                             |
| ---------------------------- | -------- | --------------------- | ------------------------------------------------------------------------------------------------- |
| `BUNNY_STREAM_LIBRARY_ID`    | yes      | `libraryId`           |                                                                                                   |
| `BUNNY_STREAM_API_KEY`       | yes      | `apiKey`              | The library's API key.                                                                            |
| `BUNNY_STREAM_CDN_HOSTNAME`  | yes      | `cdnHostname`         | The library's pull zone hostname, such as `vz-abc123.b-cdn.net`.                                  |
| `BUNNY_STREAM_TOKEN_KEY`     | yes      | `tokenKey`            | The pull zone's token authentication key.                                                         |
| `BUNNY_STREAM_UPLOAD_EXPIRY` | no       | `uploadExpirySeconds` | Default 86400. An upload has to finish within this many seconds.                                  |
| `BUNNY_STREAM_WEBHOOK_KEY`   | no       | `webhookKey`          | The library's read-only API key, which signs webhooks. Without it the host has no `notification`. |
| `BUNNY_STREAM_API_URL`       | no       | `apiBaseUrl`          | Default `https://video.bunnycdn.com`.                                                             |
| `BUNNY_STREAM_CDN_URL`       | no       | `cdnBaseUrl`          | Default `https://` and `BUNNY_STREAM_CDN_HOSTNAME`. Playback links and the startup check use it.  |

The host is not built with a value that cannot work: an API key that is empty or
holds a space, a hostname with a scheme or a path, an empty token key, or an
expiry that is not a positive whole number.

## Bunny setup

1. Create a Stream video library. Note its id, API key and pull zone hostname.
2. Turn on token authentication for the library's pull zone, so an unsigned
   playlist link is refused, and copy its token authentication key. The host's
   `check` asks the pull zone for a playlist with no token at startup, and
   startup stops unless the answer is 403. It cannot read the library's encoding
   settings, so step 4 is not checked.
3. Players load the signed playlist directly from the pull zone, not through the
   Bunny embed. In the library's security settings, leave MediaCage DRM off. If
   "Block direct URL file access" is on, add the domains of your apps to the
   allowed domains.
4. In the library's encoding settings, turn "Keep original files", "MP4
   Fallback" and "Early-Play" off. The token in a playlist link authorises the
   video's whole directory, so with the first two on a learner can edit the link
   and download `/<guid>/original` or `/<guid>/play_720p.mp4`. Early-Play exposes
   the original file publicly.
5. To use notifications, set the library's webhook URL to the API's
   `POST /api/video-hosts/bunny/notifications` route, such as
   `https://api.example.com/api/video-hosts/bunny/notifications`, and set
   `BUNNY_STREAM_WEBHOOK_KEY` to the library's read-only API key. The host
   accepts a webhook only when its `X-BunnyStream-Signature` matches the body,
   its `X-BunnyStream-Signature-Version` is `v1` and its
   `X-BunnyStream-Signature-Algorithm` is `hmac-sha256`.

## Browser upload

`upload` sends a video from the page to Bunny Stream, in a frontend built for a deployment whose `VIDEO_HOST` is `bunny`. It loads none of the server's code or dependencies.

```ts
import { upload } from "@headless-lms/adapter-video-bunny/client";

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

`ticket` is the response of `POST /api/assets`, passed in as it is. `upload` takes the `tus` ticket Bunny Stream issues:

| Field       | Value                                                                      |
| ----------- | -------------------------------------------------------------------------- |
| `protocol`  | `"tus"`                                                                    |
| `create`    | `true`                                                                     |
| `uploadUrl` | Bunny's creation endpoint.                                                 |
| `headers`   | The signature of the upload, sent on every request.                        |
| `metadata`  | Sent when the upload is created.                                           |
| `chunkSize` | The size of each chunk in bytes, or `null` to leave it to `tus-js-client`. |

### Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions that rise, and with 1 only when the upload has succeeded.                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A request that fails without an answer and an answer of 409, 423 or 5xx are retried after 0, 1, 3, 5 and 10 seconds, and the upload goes on from where it stopped. Another refusal rejects at once.

While the browser reports that it is offline (`navigator.onLine` is `false`) the upload pauses: a request that fails then waits for the browser to come back online, and the upload goes on from the byte Bunny Stream holds. An outage uses up no retry, so a laptop that loses its network keeps its upload for as long as the page stays open and the ticket's link is valid.

No fingerprint of the file is stored, so a later upload of the same file never resumes an earlier asset's link.

### Errors

A failed upload rejects with an `UploadError`: an `Error` with a `code` and, for a refusal, a `status`. Its type and `UploadErrorCode` are exported beside `upload`. Read the `code`, not the wording.

| `code`               | When                                                                                                                            | What to do                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `upload_refused`     | Bunny Stream answered with a status of 400 or more, held in `status`.                                                           | Let the author upload the file again, with a new ticket. A 413 means that the file is too large.                                    |
| `upload_interrupted` | No answer `upload` can use: a request failed without one and the retries are used up, or an answer below 400 could not be read. | Let the author upload the file again, with a new ticket.                                                                            |
| `upload_unsupported` | The ticket is not one Bunny Stream issues. Nothing is sent.                                                                     | Uploading again cannot help. The frontend is built for another provider than the server uses, so tell the person who runs the site. |

The messages:

```
Bunny Stream refused the upload (<status>)
Bunny Stream gave an answer the upload cannot use (<status>)
The upload to Bunny Stream was interrupted
```

An `upload_unsupported` error says which ticket it was given:

```
@headless-lms/adapter-video-bunny/client uploads with "tus" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
@headless-lms/adapter-video-bunny/client has the browser create a "tus" upload and was given a "tus" ticket for an upload the server created: the frontend and the deployment's VIDEO_HOST do not match
```

The `message` is safe to show or log: it never holds the ticket's upload link, headers or metadata. The `cause` can hold the signed upload link. It is the error of `tus-js-client`. Do not send it to a third party, such as an error tracker, and log `code`, `status` and `message` in place of the whole error, because a browser's console prints the `cause` too.

An error thrown by `onProgress` neither stops nor fails the upload. It is passed to `reportError`.

## Usage figures

Each org's videos sit in a collection named for the org id. Stored bytes are the
total size of the org's collections. They are `null` when Bunny gives no size
for one of them. Delivered seconds are the `watchTimeChart` of each video's
statistics, summed over the reported days. Bunny's API reference gives no unit
for the chart. It is read as seconds, which has not been confirmed against a real
library.

Bunny documents that each Bunny Player session feeds its statistics. It does not
say that playing the HLS playlist in another player, which is what the LMS does,
is counted, and it answers zero both when nobody watched and when nothing was
measured. So an org that has videos and a sum of zero for the day is reported
with `deliveredSeconds` `null`, unknown; a day when nobody watched reads the same
way. A positive sum is reported as it is, and an org with no videos is 0. Treat
delivered seconds as confirmed only once a real library shows raw HLS playback
being counted.

One `usage` call makes at most one statistics request for each video of the asked
orgs, apart from the repeats below, and none for the remaining videos of an org
whose figure is already null. With the collection and video lists it sends five
requests at a time, and it runs once a day. It
returns within 10 minutes: it starts no request in the last 10 seconds of that
time, and waits at most 5 seconds before repeating a request.

A `null` figure means unknown, not zero, and a partial sum is never reported.
A read fails with a network error, a timeout, a 5xx, or an answer that cannot be
used: a 4xx other than 401, 403 and 429, or a body that is not JSON or has an
unexpected shape. It is repeated once, and one Bunny answers with 429 up to five
times. A list is complete when every page gives the same count and the number of
different entries equals it. One that is not, because an entry repeats, the count
changes or the list ends early, is read once more from the start, and fails when
it is still not complete. After a read has failed:

- a video's statistics: the org that owns the video gets `deliveredSeconds`
  `null`, and no further statistics are read for it. The other orgs keep their
  figures. A video that is no longer in the list when it is read again does not
  count;
- the video list of an org's collection: that org gets `null` for both figures;
- the list of the library's collections: `usage` fails, and the day has no
  figures for this host.

A 401 or 403 to any request fails `usage` at once, because the key cannot read
the library. Apart from the list of collections, nothing else fails the whole
call. A run stops early after ten failed reads, or past the deadline: every
figure it has not finished is `null`, and if the collections were not all
listed, that is both figures of every org. Close to that limit it reads fewer
videos at a time until one succeeds, then five again. `deliveredSeconds` is also
`null` for an org with videos whose watch time sums to zero, as described above.

The orgs are taken in the order they are given and an earlier org's videos are
read first, so an org with more videos than one run can read never gets a
`deliveredSeconds` figure. On a day when that org comes first, the orgs after it
that have a collection get none either, apart from the few that were read while
its videos were being listed.

## Timeouts and errors

Every request to Bunny is given up after 10 seconds. Deleting a video is tried once
more after a timeout, a connection that fails, a 5xx or a 429. The second try waits
a second, or after a 429 for the time Bunny asks for, up to 5 seconds.

The error of a failed request names the operation: `Bunny Stream did not answer in 10 s:
<operation>`, `Bunny Stream could not be reached for <operation>: <reason>`, or
`Bunny Stream answered <status>: <operation>: <reason>`, with Bunny's own message as
the reason when it gives one.

A length or a stored size of 0 is what Bunny gives for a figure it does not know
yet, so the video is ready with an unknown length or without a size.

## Documentation

- [Bunny Stream](https://headless-lms.dev/docs/video-hosting/bunny): the full setup, limits and cost
- [Video hosting](https://headless-lms.dev/docs/video-hosting): how a video goes from upload to playback on any host
- [Change the video host](https://headless-lms.dev/docs/video-hosting/changing-provider)
