# @headless-lms/adapter-video-cloudflare

Cloudflare Stream implementation of the `VideoHost` port from
`@headless-lms/core/types`. The server creates each upload at Cloudflare and the
browser sends the file straight to it with the tus protocol. Cloudflare encodes
the video, and learners play it as HLS through a link the server signs itself.
Every video requires a signed link, so a video id alone plays nothing.

The adapter reads no environment itself. The installation's `config.ts` parses
env into a `CloudflareStreamConfig`:

```ts
import type { CloudflareStreamConfig } from "@headless-lms/adapter-video-cloudflare";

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

and `main.ts` constructs the host and passes it to the container:

```ts
import { CloudflareStreamVideoHost } from "@headless-lms/adapter-video-cloudflare";

const cloudflareStream = loadCloudflareStreamConfig();
const container = await createContainer(config, {
  adapters: {
    video: cloudflareStream && new CloudflareStreamVideoHost(cloudflareStream),
  },
});
```

`video` is the host that takes new uploads. **Keep this host wired while assets
remain on it.** After moving to another provider, pass it in
`videoHosts: [new CloudflareStreamVideoHost(cloudflareStream)]` and leave its
variables in place. A read of a video whose host is not wired succeeds, but the
video comes back without a link: its `url`, `delivery` and `downloadUrl` are null,
and lessons, downloads and events leave it out.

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

## Environment variables (reference installation)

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
