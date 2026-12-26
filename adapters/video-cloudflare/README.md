# @headless-lms/adapter-video-cloudflare

Hosts the videos of a [headless LMS](https://github.com/mdwt/headless-lms) on [Cloudflare Stream](https://developers.cloudflare.com/stream/). One package holds both sides: the server creates each upload, tracks the encoding and signs the playback links, and the browser sends the file straight to Cloudflare with the [tus](https://tus.io) protocol. Learners play the video as HLS. Every video requires a signed link, so a video id alone plays nothing.

## Entry points

| Import                                          | Runs in   | Exports                                                                                                                                                                        |
| ----------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@headless-lms/adapter-video-cloudflare/server` | Node.js   | `CloudflareStreamVideoHost`, which implements the `VideoHost` port of `@headless-lms/core/types`, and the type of its config, `CloudflareStreamConfig`. See [Server](#server). |
| `@headless-lms/adapter-video-cloudflare/client` | A browser | `upload` and its types. See [Browser upload](#browser-upload).                                                                                                                 |

There is no root import: `@headless-lms/adapter-video-cloudflare` alone resolves to nothing.

## Install

```sh
pnpm add @headless-lms/adapter-video-cloudflare
```

Install it in the API's project for the server side, and in each frontend that uploads videos for the browser side.

## Server

The adapter reads no environment itself. The installation's `config.ts` parses env into a `CloudflareStreamConfig`:

```ts
import type { CloudflareStreamConfig } from "@headless-lms/adapter-video-cloudflare/server";

const REQUIRED = [
  "CLOUDFLARE_STREAM_ACCOUNT_ID",
  "CLOUDFLARE_STREAM_API_TOKEN",
  "CLOUDFLARE_STREAM_CUSTOMER_CODE",
  "CLOUDFLARE_STREAM_SIGNING_KEY_ID",
  "CLOUDFLARE_STREAM_SIGNING_KEY",
];

export function loadCloudflareStreamConfig(): CloudflareStreamConfig | undefined {
  const { env } = process;
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length === REQUIRED.length) {
    return undefined;
  }
  if (missing.length > 0) {
    throw new Error(`incomplete Cloudflare Stream configuration: set ${missing.join(", ")}`);
  }
  return {
    accountId: env.CLOUDFLARE_STREAM_ACCOUNT_ID!,
    apiToken: env.CLOUDFLARE_STREAM_API_TOKEN!,
    customerCode: env.CLOUDFLARE_STREAM_CUSTOMER_CODE!,
    signingKeyId: env.CLOUDFLARE_STREAM_SIGNING_KEY_ID!,
    signingKey: env.CLOUDFLARE_STREAM_SIGNING_KEY!,
    ...(env.CLOUDFLARE_STREAM_MAX_DURATION_SECONDS
      ? { maxDurationSeconds: Number(env.CLOUDFLARE_STREAM_MAX_DURATION_SECONDS) }
      : {}),
    ...(env.CLOUDFLARE_STREAM_UPLOAD_EXPIRY
      ? { uploadExpirySeconds: Number(env.CLOUDFLARE_STREAM_UPLOAD_EXPIRY) }
      : {}),
    ...(env.CLOUDFLARE_STREAM_WEBHOOK_SECRET
      ? { webhookSecret: env.CLOUDFLARE_STREAM_WEBHOOK_SECRET }
      : {}),
  };
}
```

`main.ts` constructs the host and passes it to the container:

```ts
import { CloudflareStreamVideoHost } from "@headless-lms/adapter-video-cloudflare/server";
import { createContainer } from "@headless-lms/server";
import { loadCloudflareStreamConfig, loadServerConfig } from "./config.js";

const config = loadServerConfig();
const cloudflare = loadCloudflareStreamConfig();

const container = await createContainer(config, {
  adapters: {
    video: cloudflare && new CloudflareStreamVideoHost(cloudflare),
  },
});
```

`video` is the active host, the one that takes new uploads. **Keep this host wired while assets remain on it.** After moving to another provider, pass it in `videoHosts` and leave its variables in place. A read of a video whose host is not wired succeeds, but the video comes back without a link: its `url`, `delivery` and `downloadUrl` are null, and lessons, downloads and events leave it out.

## Configuration

The variables are the ones the reference installation (`apps/api`) reads.

| Variable                                 | Required | Maps to               | Notes                                                                      |
| ---------------------------------------- | -------- | --------------------- | -------------------------------------------------------------------------- |
| `CLOUDFLARE_STREAM_ACCOUNT_ID`           | yes      | `accountId`           |                                                                            |
| `CLOUDFLARE_STREAM_API_TOKEN`            | yes      | `apiToken`            | Stream edit rights and, for usage, account analytics read.                 |
| `CLOUDFLARE_STREAM_CUSTOMER_CODE`        | yes      | `customerCode`        | The `<code>` of `customer-<code>.cloudflarestream.com`.                    |
| `CLOUDFLARE_STREAM_SIGNING_KEY_ID`       | yes      | `signingKeyId`        | The `id` of the signing key.                                               |
| `CLOUDFLARE_STREAM_SIGNING_KEY`          | yes      | `signingKey`          | The `pem` of the signing key, base64 as returned.                          |
| `CLOUDFLARE_STREAM_MAX_DURATION_SECONDS` | no       | `maxDurationSeconds`  | Default 14400. The longest video accepted, and the reservation per upload. |
| `CLOUDFLARE_STREAM_UPLOAD_EXPIRY`        | no       | `uploadExpirySeconds` | Default 21600. How long an upload link lives.                              |
| `CLOUDFLARE_STREAM_WEBHOOK_SECRET`       | no       | `webhookSecret`       | The `secret` of the webhook. Without it the host takes no notifications.   |
| `CLOUDFLARE_STREAM_API_URL`              | no       | `apiBaseUrl`          | Default `https://api.cloudflare.com/client/v4`.                            |

The host is not built with a value that cannot work: an API token that is empty or
holds a space, a customer code that is anything but the code itself, a signing key
that is not the returned `pem`, or a duration or an expiry that is not a positive
whole number.

## Cloudflare setup

1. Turn on Stream for the account and buy storage minutes. Take the account id
   from the dashboard, and the customer code from any Stream link: it is the
   `<code>` of `customer-<code>.cloudflarestream.com`.
2. Create an account API token with **Stream: Edit** and, for the daily usage
   figures, **Account Analytics: Read**.
3. Create the signing key once:

   ```sh
   curl -X POST -H "Authorization: Bearer $CLOUDFLARE_STREAM_API_TOKEN" \
     "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_STREAM_ACCOUNT_ID/stream/keys"
   ```

   Set `CLOUDFLARE_STREAM_SIGNING_KEY_ID` to `result.id` and
   `CLOUDFLARE_STREAM_SIGNING_KEY` to `result.pem`, base64 exactly as returned.
   Cloudflare never shows the key again. Deleting it stops every link signed
   with it.

4. Optional: have Cloudflare notify the API when a video is ready or has failed.
   Without this the API asks Cloudflare on its own schedule.

   ```sh
   curl -X PUT -H "Authorization: Bearer $CLOUDFLARE_STREAM_API_TOKEN" \
     "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_STREAM_ACCOUNT_ID/stream/webhook" \
     --data '{"notificationUrl":"https://api.example.com/api/video-hosts/cloudflare/notifications"}'
   ```

   Set `CLOUDFLARE_STREAM_WEBHOOK_SECRET` to `result.secret`. Cloudflare allows
   one webhook per account, so this call replaces the one the account has; give
   each deployment that needs notifications its own account.

## Browser upload

`upload` sends a video from the page to Cloudflare Stream, in a frontend built for a deployment whose `VIDEO_HOST` is `cloudflare`. It loads none of the server's code or dependencies.

```ts
import { upload } from "@headless-lms/adapter-video-cloudflare/client";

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

`ticket` is the response of `POST /api/assets`, passed in as it is. `upload` takes the `tus` ticket Cloudflare Stream issues:

| Field       | Value                             |
| ----------- | --------------------------------- |
| `protocol`  | `"tus"`                           |
| `create`    | `false`                           |
| `uploadUrl` | The upload the server created.    |
| `headers`   | Sent on every request.            |
| `chunkSize` | The size of each chunk, in bytes. |

No creation request is made.

### Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions that rise, and with 1 only when the upload has succeeded.                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A request that fails without an answer and an answer of 409, 423 or 5xx are retried after 0, 1, 3, 5 and 10 seconds, and the upload goes on from where it stopped. Another refusal rejects at once.

While the browser reports that it is offline (`navigator.onLine` is `false`) the upload pauses: a request that fails then waits for the browser to come back online, and the upload goes on from the byte Cloudflare Stream holds. An outage uses up no retry, so a laptop that loses its network keeps its upload for as long as the page stays open and the ticket's link is valid.

No fingerprint of the file is stored, so a later upload of the same file never resumes an earlier asset's link.

### Errors

A failed upload rejects with an `UploadError`: an `Error` with a `code` and, for a refusal, a `status`. Its type and `UploadErrorCode` are exported beside `upload`. Read the `code`, not the wording.

| `code`               | When                                                                                                                            | What to do                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `upload_refused`     | Cloudflare Stream answered with a status of 400 or more, held in `status`.                                                      | Let the author upload the file again, with a new ticket. A 413 means that the file is too large.                                    |
| `upload_interrupted` | No answer `upload` can use: a request failed without one and the retries are used up, or an answer below 400 could not be read. | Let the author upload the file again, with a new ticket.                                                                            |
| `upload_unsupported` | The ticket is not one Cloudflare Stream issues. Nothing is sent.                                                                | Uploading again cannot help. The frontend is built for another provider than the server uses, so tell the person who runs the site. |

The messages:

```
Cloudflare Stream refused the upload (<status>)
Cloudflare Stream gave an answer the upload cannot use (<status>)
The upload to Cloudflare Stream was interrupted
```

An `upload_unsupported` error says which ticket it was given:

```
@headless-lms/adapter-video-cloudflare/client uploads with "tus" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
@headless-lms/adapter-video-cloudflare/client uploads to a "tus" upload the server created and was given a "tus" ticket that has the browser create the upload: the frontend and the deployment's VIDEO_HOST do not match
```

The `message` is safe to show or log: it never holds the ticket's upload link, headers or metadata. The `cause` can hold the signed upload link. It is the error of `tus-js-client`. Do not send it to a third party, such as an error tracker, and log `code`, `status` and `message` in place of the whole error, because a browser's console prints the `cause` too.

An error thrown by `onProgress` neither stops nor fails the upload. It is passed to `reportError`.

## Storage reserved by an upload

Cloudflare reserves `maxDurationSeconds` of the account's stored minutes for each
upload, until the upload finishes or its link expires. A video longer than that
fails with `ERR_DURATION_EXCEED_CONSTRAINT`. An abandoned upload holds its
reservation until the link expires, which is why the link lives six hours by
default: with the defaults, ten abandoned uploads hold 40 hours of quota for six
hours. When the account has no room left, Cloudflare refuses the upload and the
API answers 400 with Cloudflare's reason.

## Playback links

Links live for the deployment's `DELIVERY_URL_EXPIRY`, up to the 24 hours
Cloudflare allows; a longer lifetime is cut to 24 hours. Cloudflare holds no file
to download, so a library video on this host has no download link.

## Usage

Once a day the API reads the minutes delivered per org, in one analytics query,
and the minutes stored, in one call per org. Cloudflare samples the delivered
minutes, so they can differ from the invoice.

An org's stored figure from Cloudflare (`storedSeconds`) is null for the day when
it could not be read; it does not mean that the org stores nothing. Its delivered
figure is kept, and the LMS's own count of the org's stored minutes is not
affected. The storage calls stop early, so that the run stays short, and every org
not read by then gets null:

- at once when Cloudflare answers 401 or 403, which means the token cannot read
  storage;
- at once when Cloudflare limits the token, unless it asks for a wait of two
  seconds or less, which is waited out one time;
- when three orgs have failed for another reason. Such a call is retried once, up
  to eight retries in a run;
- after 600 storage requests in a run, retries included;
- 120 seconds after the run started.

The analytics query is tried once more when it fails. When the second try fails
too, every Cloudflare figure of the day is null.

## API rate limit

Cloudflare allows 1,200 API requests per five minutes, counted per user across
all their tokens, and blocks every call for the next five minutes after that.
Uploads, refreshes, deletions and the daily storage calls share that allowance;
playback links are signed by the API and use none of it. While Cloudflare is
blocking, a new upload answers 503 and can be tried again.

A daily run makes at most 600 storage requests, half of that allowance, so the run
alone cannot block the deployment's uploads. With more than 600 orgs holding videos
here, the stored figure from Cloudflare is therefore null every day for the orgs
past the first 600; with slow answers the 120 seconds can end the run sooner.
Their delivered figure is read as for every other org.

A request that Cloudflare has not answered in 10 seconds is given up. Deleting a
video is tried once more after a timeout, a connection that fails, a 5xx or a 429,
and so is the analytics query after any failure. A 429 is waited out for the time
Cloudflare asks for, up to 5 seconds.

The error of a failed request names the operation: `Cloudflare Stream did not answer in 10 s:
<operation>`, `Cloudflare Stream could not be reached for <operation>: <reason>`,
or `Cloudflare Stream answered <status> to <operation>: <reason>`.

## Documentation

- [Cloudflare Stream](https://headless-lms.dev/docs/video-hosting/cloudflare): the full setup, limits and cost
- [Video hosting](https://headless-lms.dev/docs/video-hosting): how a video goes from upload to playback on any host
- [Change the video host](https://headless-lms.dev/docs/video-hosting/changing-provider)
