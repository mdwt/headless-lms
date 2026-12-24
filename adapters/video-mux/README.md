# @headless-lms/adapter-video-mux

Mux implementation of the `VideoHost` port from `@headless-lms/core/types`, with
the host id `mux`. The browser uploads straight to a Mux direct upload, in
chunks. Mux encodes the video and serves it as HLS through links the adapter
signs locally. Mux hands out no file, so a video on this host is not
downloadable. Delivered seconds per org come from Mux's delivery usage; Mux
reports no stored size.

The adapter reads no environment itself. The installation's `config.ts` parses
env into a `MuxConfig` and `main.ts` injects the constructed adapter.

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

## Wiring

In `config.ts`:

```ts
import type { MuxConfig } from "@headless-lms/adapter-video-mux";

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

In `main.ts`:

```ts
import { MuxVideoHost } from "@headless-lms/adapter-video-mux";

const muxConfig = loadMuxConfig();

const container = await createContainer(config, {
  adapters: {
    video: muxConfig && new MuxVideoHost(muxConfig),
  },
});
```

`video` is the active host, the one new videos go to. A host that is not active
and still holds videos goes in `videoHosts`.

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

## Changing provider

Keep this host wired while assets remain on it. A video stays on the host it was
uploaded to. A read of a video whose host is not wired succeeds, but the video
comes back without a link: its `url`, `delivery` and `downloadUrl` are null, and
lessons, downloads and events leave it out.
