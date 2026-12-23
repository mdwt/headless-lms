# @headless-lms/adapter-video-bunny

Bunny Stream implementation of the `VideoHost` port from `@headless-lms/core/types`,
host id `bunny`. The browser uploads straight to Bunny over tus, and videos play
as HLS from the library's pull zone through links signed for one video's
directory. The host has no download, so a video on it is not downloadable.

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
4. In the library's encoding settings, turn "Keep original files", "MP4
   Fallback" and "Early-Play" off. The token in a playlist link authorises the
   video's whole directory, so with the first two on a learner can edit the link
   and download `/<guid>/original` or `/<guid>/play_720p.mp4`. Early-Play exposes
   the original file publicly.
5. To use notifications, set the library's webhook URL to the API's
   `POST /api/video-hosts/bunny/notifications` route, such as
   `https://api.example.com/api/video-hosts/bunny/notifications`, and set
   `BUNNY_STREAM_WEBHOOK_KEY` to the library's read-only API key.

## Usage figures

Each org's videos sit in a collection named for the org id. Stored bytes are the
total size of the org's collections. They are `null` when Bunny gives no size
for one of them. Delivered seconds are the `watchTimeChart` of each video's
statistics, summed over the reported days. Bunny's API reference gives no unit
for the chart; it is read as seconds until the live suite says otherwise.

Bunny documents that each Bunny Player session feeds its statistics. It does not
say that playing the HLS playlist in another player, which is what the LMS does,
is counted, and it answers zero both when nobody watched and when nothing was
measured. So an org that has videos and a sum of zero for the day is reported
with `deliveredSeconds` `null`, unknown; a day when nobody watched reads the same
way. A positive sum is reported as it is, and an org with no videos is 0. Treat
delivered seconds as confirmed only once a real library shows raw HLS playback
being counted.

One `usage` call makes one statistics request per video of the asked orgs, plus
the collection and video lists, five requests at a time, and runs once a day. It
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

Every request to Bunny is given up after 10 seconds.
