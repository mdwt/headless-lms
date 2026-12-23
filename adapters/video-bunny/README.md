# @headless-lms/adapter-video-bunny

Bunny Stream implementation of the `VideoHost` port from `@headless-lms/core/types`,
host id `bunny`. The browser uploads straight to Bunny over tus, and videos play
as HLS from the library's pull zone through links signed for one video's
directory. Bunny keeps no file to hand out, so a video on this host is not
downloadable.

The adapter reads no environment itself. The installation's `config.ts` parses
env into a `BunnyStreamConfig`:

```ts
import type { BunnyStreamConfig } from "@headless-lms/adapter-video-bunny";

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

and `main.ts` constructs the host and passes it to the container as `video`, the
active host, or in `videoHosts`, when another host is active and videos remain on
this one:

```ts
import { BunnyStreamVideoHost } from "@headless-lms/adapter-video-bunny";

const bunny = loadBunnyStreamConfig();

const container = await createContainer(config, {
  adapters: {
    storage: new MinioStorageAdapter(loadStorageConfig()),
    ...(bunny ? { video: new BunnyStreamVideoHost(bunny) } : {}),
  },
});
```

Keep this host wired while assets remain on it: a read of a video whose host is
not wired fails.

## Configuration

| Variable                     | Required | Maps to               | Notes                                                                                             |
| ---------------------------- | -------- | --------------------- | ------------------------------------------------------------------------------------------------- |
| `BUNNY_STREAM_LIBRARY_ID`    | yes      | `libraryId`           |                                                                                                   |
| `BUNNY_STREAM_API_KEY`       | yes      | `apiKey`              | The library's API key.                                                                            |
| `BUNNY_STREAM_CDN_HOSTNAME`  | yes      | `cdnHostname`         | The library's pull zone hostname, such as `vz-abc123.b-cdn.net`.                                  |
| `BUNNY_STREAM_TOKEN_KEY`     | yes      | `tokenKey`            | The pull zone's token authentication key.                                                         |
| `BUNNY_STREAM_UPLOAD_EXPIRY` | no       | `uploadExpirySeconds` | Default 86400. An upload has to finish within this many seconds.                                  |
| `BUNNY_STREAM_WEBHOOK_KEY`   | no       | `webhookKey`          | The library's read-only API key, which signs webhooks. Without it the host has no `notification`. |

`apiBaseUrl` defaults to `https://video.bunnycdn.com`.

## Bunny setup

1. Create a Stream video library. Note its id, API key and pull zone hostname.
2. Turn on token authentication for the library's pull zone, so an unsigned
   playlist link is refused, and copy its token authentication key.
3. Players load the signed playlist directly from the pull zone, not through the
   Bunny embed. In the library's security settings, leave MediaCage DRM off. If
   "Block direct URL file access" is on, add the domains of your apps to the
   allowed domains.
4. To use notifications, set the installation's video notifications route as the
   library's webhook URL, and set `BUNNY_STREAM_WEBHOOK_KEY` to the library's
   read-only API key.

## Usage figures

Each org's videos sit in a collection named for the org id. Stored bytes are the
total size of the org's collections. Delivered seconds are the `watchTimeChart`
of each video's statistics, summed over the reported days. Bunny's API reference
gives no unit for the chart; it is read as seconds until the live suite says
otherwise.
