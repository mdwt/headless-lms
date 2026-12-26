# Video hosting end to end

These scripts run the video adapters, the upload packages, the API and the two apps against a local
fake of Cloudflare Stream, Mux, Bunny Stream and AWS MediaConvert. No provider account is needed.

| Script                   | What it checks                                                         | Needs                                                           |
| ------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| `selftest.mjs`           | Each adapter against the fake, from ticket to delete                   | Built adapters, RustFS                                          |
| `upload-packages.sh`     | Each upload package from a real browser, with failures on the way      | The above, built upload packages, `agent-browser`, `jq`         |
| `run-fake.sh <provider>` | The API with that provider, from upload to delete, and a failed encode | The above, a built API, a migrated Postgres database, Hatchet   |
| `browser-cloudflare.sh`  | A video from the admin's lesson builder to a learner's screen          | A running API, admin app and student app, `agent-browser`, `jq` |

## What a pass means

| Provider               | Playback in `selftest.mjs` and `run-fake.sh`                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare Stream, Mux | The link has the right address, and its token has the right algorithm, key id, signature, video and expiry. Nothing is played.                                |
| Bunny Stream           | The link has the right address, and its token matches the path and the expiry. Nothing is played.                                                             |
| AWS MediaConvert       | The playlist, every rendition and a segment of each are fetched through the real CloudFront function. The segments are made up, unless `FAKE_HLS_DIR` is set. |

A pass does not show that:

- the provider encodes the video. The fake encodes nothing.
- the usage report works. The fake does not answer the usage endpoints.
- AWS accepts the request signatures. The AWS SDK makes them, and the fake reads only the region and the service they name.
- an S3 bucket takes uploads from a browser. The PUT goes to RustFS, which allows every origin here. A bucket without one would not show here.

## Build

The first two scripts need:

```bash
pnpm --filter "@headless-lms/adapter-video-*..." --filter @headless-lms/adapter-storage-minio build
```

`run-fake.sh` also needs `pnpm build:packages` and `pnpm --filter @headless-lms/api build`.

Every script exits 0 when all its checks pass. It stops the processes and browsers it started, also after
Ctrl-C or `SIGTERM`. The fake and the API it starts listen on `127.0.0.1` only.

## selftest.mjs

```bash
node e2e/video/selftest.mjs
```

Starts the fake inside its own process and prints `ok cloudflare`, `ok mux`, `ok bunny` and
`ok mediaconvert`, or `FAIL <provider>` with the reason. For MediaConvert it also checks the renditions of
seven source sizes, a source file that cannot be read, and that a delete leaves nothing in the video's
folder.

Only this script checks Cloudflare Stream's failure code: the API returns a failure's reason on the asset and
not its code.

## upload-packages.sh

```bash
bash e2e/video/upload-packages.sh
```

Uploads a file with each package through `harness/index.html` and compares the SHA-256 of what the page
sent with what the provider holds. Prints an `ok` line for each check:

- an upload: 120 MiB for Cloudflare Stream, which takes chunks of 50 MiB, and 20 MiB for the others.
  `E2E_UPLOAD_SIZE` sets one size for all, in bytes.
- an upload with chunks stored in part, cut off or answered 503, for Cloudflare Stream, Mux and Bunny
  Stream. The requests must be exactly the ones that resume it.
- for Mux, an upload whose answers do not let the page read `Range`, once with every chunk stored and once
  with a chunk answered 503, after which the page sends the file again from the start.
- the refusal of another provider's ticket.

When it ends, it deletes the file it put in the bucket for MediaConvert.

## run-fake.sh

```bash
bash e2e/video/run-fake.sh mux
```

Starts the fake, starts an API with `VIDEO_HOST` set to the provider, and runs `api-flow.mjs`. Prints a
`PASS` line per step and ends with `ok <provider>`. A lesson is saved while its video is processing, and must
list it without a link until it is ready and with its link after that, with no second save. A second video gets forged notifications, which must
answer 401 and change nothing, and then a failed encode, whose reason must show on the asset. The forged
ones have a wrong signature, a changed body, no signature or a day-old time, where the provider has them.
A failed or interrupted run deletes its videos through the API. For Mux, the first confirm comes
before Mux has made the asset.

The API reads the root `.env`. The script sets the port, storage and video variables over it, and empties
those of the other providers.

| Variable                                                                       | Default                                   |                                                                                                                |
| ------------------------------------------------------------------------------ | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `API_PORT`                                                                     | `8000`                                    | Must be free. Stop a running API or pick another port.                                                         |
| `DATABASE_URL`                                                                 | the one in `.env`                         |                                                                                                                |
| `STORAGE_BUCKET`                                                               | `vh-e2e-fake`                             | Created when missing.                                                                                          |
| `STORAGE_ENDPOINT`, `STORAGE_PORT`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | the RustFS of `docker/docker-compose.yml` | For MediaConvert the API uses the S3 adapter on the same RustFS.                                               |
| `HATCHET_CLIENT_NAMESPACE`                                                     | `e2e_video`                               | Keeps this API's jobs apart from those of another API on the same Hatchet.                                     |
| `E2E_SEED_FILE`                                                                | `e2e/.seed.json`                          | When the file is missing, `e2e/api.e2e.mjs` runs first and writes it. It must belong to the database in use.   |
| `E2E_RESULTS_DIR`                                                              | `e2e/results`                             | Logs: `api-<provider>.log`, `fake-<provider>.log`, `seed.log`.                                                 |
| `DELIVERY_URL_EXPIRY`                                                          | `21600`                                   | Set for the API. The links must last this long, and at most 24 hours on Cloudflare Stream.                     |
| `E2E_ENV_FILE`                                                                 | the root `.env`                           |                                                                                                                |
| `E2E_FINISH_VIA`                                                               | `notify`                                  | `notify` sends the provider's notification. `job` sends none and waits up to four minutes for the refresh job. |

A command after the provider runs in place of `api-flow.mjs`, with the fake and the API up:

```bash
bash e2e/video/run-fake.sh bunny sleep 600
```

## browser-cloudflare.sh

```bash
E2E_VIDEO_FILE=clip.mp4 bash e2e/video/browser-cloudflare.sh
```

Signs in to both apps, drops the file into a new lesson, waits until the block shows `Processing`, checks
which provider holds the video and saves. The student app must then say that the video is still processing.
Once it is ready the block plays it with nothing left to save, and the student app plays the lesson after a
reload and resumes after another. The clip must be longer than about eight seconds, and its encoding must
take longer than the save and the student's first look, about 20 seconds. Prints a `PASS` line per step and
writes `video-01-admin.png` to `video-10-student-resumed.png` into `E2E_RESULTS_DIR`. A failure
writes `video-failure.png`.

When it ends, passed or failed, it deletes the lesson and the video through the API, and exits 1 if it
cannot. The API only logs a delete that the provider refuses, so look for `video not removed at its host` in
its log after a run against a real account.

`VIDEO_HOST` names the provider that must hold the video. It is `cloudflare` when unset.

It reads `E2E_API_URL`, `E2E_ADMIN_ORIGIN`, `E2E_STUDENT_ORIGIN`, `E2E_SEED_FILE`, `E2E_RESULTS_DIR` and
`E2E_VIDEO_FILE`, as `e2e/browser.sh` does, and `E2E_READY_TIMEOUT_SECONDS` (default 600) for the
encoding. The seed must have been made with the same student origin.

The fake cannot serve Cloudflare, Mux or Bunny playback, because their links point at the provider's own
domain. It does serve MediaConvert playback. To run the script with no account, start the admin and student
apps against the API's port, from `next build` and `next start`, then:

```bash
FAKE_HLS_DIR=/path/to/hls FAKE_AUTO_FINISH_SECONDS=40 E2E_VIDEO_FILE=clip.mp4 \
  bash e2e/video/run-fake.sh mediaconvert bash e2e/video/browser-cloudflare.sh
```

`FAKE_HLS_DIR` holds a playable HLS rendition: `index.m3u8`, a multivariant playlist, and the playlists
and segments it names, all in one folder.

## The fake

`node e2e/video/fake-providers.mjs` listens on `FAKE_PORT` (default 8017). It has no dependency.

| Path                                                        |                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/cloudflare`, `/mux`, `/bunny`, `/mediaconvert`            | The provider's API and upload endpoints, for the adapter's `*_API_URL` or `_ENDPOINT` variable                                                                                                                                                                                        |
| `/v/*`, also at `/mediaconvert-cdn/v/*`                     | The CloudFront distribution for MediaConvert: runs `adapters/video-mediaconvert/cloudfront/viewer-request.js`, then serves the object from the bucket                                                                                                                                 |
| `/_harness/`                                                | The upload page                                                                                                                                                                                                                                                                       |
| `GET /_fake/env/<provider>`                                 | The variables that point an API at the fake, as JSON                                                                                                                                                                                                                                  |
| `GET /_fake/requests?provider=`                             | Every request so far                                                                                                                                                                                                                                                                  |
| `GET /_fake/uploads/<provider>/<key>`                       | Bytes received, whether the upload is complete, and its SHA-256                                                                                                                                                                                                                       |
| `GET /_fake/objects?prefix=`                                | The keys in the bucket                                                                                                                                                                                                                                                                |
| `DELETE /_fake/objects?prefix=`                             | Deletes the folder of one video, `org/<org>/video/<asset>/`                                                                                                                                                                                                                           |
| `POST /_fake/playback` `{provider, key, url}`               | Checks a playback link of Cloudflare, Mux or Bunny as the provider would. Answers 403 with the reason, or `expiresAt`.                                                                                                                                                                |
| `POST /_fake/faults` `{provider, key, chunks}`              | What happens to the next chunks of an upload, in order: `none`, `half` (part is stored), `drop` (the connection is cut), `refuse` (503)                                                                                                                                               |
| `POST /_fake/hold`, `POST /_fake/release` `{provider, key}` | Mux only. Between the two, Mux has the bytes and has not made the asset.                                                                                                                                                                                                              |
| `POST /_fake/hideRange` `{provider, key}`                   | Mux only. The page cannot read `Range` on the answers.                                                                                                                                                                                                                                |
| `POST /_fake/receive` `{provider, key, video}`              | Marks the bytes as arrived. With `video: false`, MediaConvert gets a file it cannot read.                                                                                                                                                                                             |
| `POST /_fake/progress` `{provider, key, percent}`           | Sets how far the encoding is. Mux reports none.                                                                                                                                                                                                                                       |
| `POST /_fake/finish` `{provider, key, durationSeconds}`     | Finishes the encoding. For MediaConvert, writes the HLS files into the bucket.                                                                                                                                                                                                        |
| `POST /_fake/fail` `{provider, key, reason}`                | Fails the encoding                                                                                                                                                                                                                                                                    |
| `POST /_fake/notify` `{provider, key, to, forge}`           | Signs the provider's notification of the video's state and posts it to `to`. `forge` makes it one the API must refuse: `signature` (another secret), `unsigned` (no signature), `body` (changed after signing, not for MediaConvert) or `old` (signed a day ago, Cloudflare and Mux). |
| `POST /_fake/probe` `{width, height, rotation, audio}`      | What MediaConvert finds in the next source files                                                                                                                                                                                                                                      |

`key` is the key the adapter stores. In a path it is URL-encoded.

`FAKE_AUTO_FINISH_SECONDS` finishes every video that long after its bytes arrive.

The fake refuses:

- Cloudflare Stream: a chunk under 5 MiB, over 200 MiB, not a multiple of 256 KiB, or of another size than
  the first. The last chunk may be smaller.
- Mux: a chunk that starts beyond the byte after what is stored, ends past the total, is not a multiple
  of 256 KiB, or names another total. The last chunk may be of any size. A cancel once the asset exists.
- Bunny Stream: an upload whose signature or expiry is wrong.
- MediaConvert: a client token over 64 characters, a `ListJobs` page over 20, and a job with an output side
  under 32 or over 4096 pixels. A job with an odd output side ends in error 1040, and one whose source is not
  an MP4 or QuickTime file in error 1010.

It also checks a MediaConvert job against the adapter's built-in ladder, and refuses one that fails a check.
AWS would take some of these. Job templates are not modelled. It checks:

- the input: `fileInput` is an S3 file and `videoSelector.rotate` is `AUTO`.
- the output group: `type` is `HLS_GROUP_SETTINGS`, `destination` is in S3, `segmentControl` is
  `SEGMENTED_FILES` or `SINGLE_FILE`, `segmentLength` is 6, `minSegmentLength` is a whole number, and
  `progressiveWriteHlsManifest` is `DISABLED`.
- the number of outputs: the source's own size, at most 1080 on the shorter side and 4096 on the longer, then
  720 and 480 where they are smaller, or one output when `Probe` cannot read the source.
- each output: a `nameModifier` of its own, the container `M3U8`, and a `width` and `height` from 32 to 4096
  when they are given.
- each output's video: the codec `H_264`, `rateControlMode` `QVBR`, a `maxBitrate` of 1000 or more, a known
  `qualityTuningLevel`, `framerateControl` `INITIALIZE_FROM_SOURCE` and `gopSizeUnits` `AUTO`.
- each output's audio: some when the source has audio and none when it has none, from an audio selector of
  the input, with the codec `AAC` and a `bitrate`, `codingMode` and `sampleRate` that AAC has.
- the names of the fields in the objects that hold these settings. A field it does not know is refused there.

It accepts a job that lacks any other setting, such as `timecodeConfig`, `m3u8Settings`,
`directoryStructure` or an output's `width` and `height`. It also accepts a field it does not know anywhere
else, such as beside `settings` or inside `videoSelector`.

`node e2e/video/mint-ticket.mjs <provider> [bytes]` prints an upload ticket made by the real adapter.
