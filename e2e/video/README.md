# Video hosting end to end

These scripts run the video adapters, the upload packages, the API and the two apps against a local
stand-in for Cloudflare Stream, Mux, Bunny Stream and AWS MediaConvert. No provider account is needed.

| Script                   | What it proves                                                      | Needs                                                           |
| ------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------- |
| `selftest.mjs`           | Each adapter works against the fake, from ticket to delete          | Built adapters, MinIO                                           |
| `upload-packages.sh`     | Each upload package sends a file from a real browser                | The above, built upload packages, `agent-browser`, `jq`         |
| `run-fake.sh <provider>` | The API takes a course video from upload to delete on that provider | The above, a built API, a migrated Postgres database, Hatchet   |
| `browser-cloudflare.sh`  | A video goes from the admin's lesson builder to a learner's screen  | A running API, admin app and student app, `agent-browser`, `jq` |

Build what the first two need:

```bash
pnpm --filter "@headless-lms/adapter-video-*" --filter "@headless-lms/video-upload*" \
  --filter @headless-lms/adapter-storage-minio build
```

`run-fake.sh` also needs `pnpm build:packages` and `pnpm --filter @headless-lms/api build`.

Every script exits 0 when all its checks pass. It stops the processes and browsers it started.

## selftest.mjs

```bash
node e2e/video/selftest.mjs
```

Starts the fake inside its own process and prints `ok cloudflare`, `ok mux`, `ok bunny` and
`ok mediaconvert`, or `FAIL <provider>` with the reason.

## upload-packages.sh

```bash
bash e2e/video/upload-packages.sh
```

Uploads 20 MiB with each package through `harness/index.html`, compares the SHA-256 of what the page
sent with what the provider holds, then hands each package another provider's ticket. Prints two `ok`
lines per provider: the upload and the refusal. `E2E_UPLOAD_SIZE` changes the size, in bytes.

## run-fake.sh

```bash
bash e2e/video/run-fake.sh mux
```

Starts the fake, starts an API with `VIDEO_HOST` set to the provider, and runs `api-flow.mjs`. Prints a
`PASS` line per step and ends with `ok <provider>`. The API reads the root `.env`. The script sets the
port, storage and video variables over it, and empties those of the other providers.

| Variable                                                                       | Default                                  |                                                                                                                |
| ------------------------------------------------------------------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `API_PORT`                                                                     | `8000`                                   | Must be free. Stop a running API or pick another port.                                                         |
| `DATABASE_URL`                                                                 | the one in `.env`                        |                                                                                                                |
| `STORAGE_BUCKET`                                                               | `vh-e2e-fake`                            | Created when missing.                                                                                          |
| `STORAGE_ENDPOINT`, `STORAGE_PORT`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | the MinIO of `docker/docker-compose.yml` | For MediaConvert the API uses the S3 adapter on the same MinIO.                                                |
| `HATCHET_CLIENT_NAMESPACE`                                                     | `e2e_video`                              | Keeps this API's jobs apart from those of another API on the same Hatchet.                                     |
| `E2E_SEED_FILE`                                                                | `e2e/.seed.json`                         | When the file is missing, `e2e/api.e2e.mjs` runs first and writes it. It must belong to the database in use.   |
| `E2E_RESULTS_DIR`                                                              | `e2e/results`                            | Logs: `api-<provider>.log`, `fake-<provider>.log`, `seed.log`.                                                 |
| `E2E_ENV_FILE`                                                                 | the root `.env`                          |                                                                                                                |
| `E2E_FINISH_VIA`                                                               | `notify`                                 | `notify` sends the provider's notification. `job` sends none and waits up to four minutes for the refresh job. |

A command after the provider runs in place of `api-flow.mjs`, with the fake and the API up:

```bash
bash e2e/video/run-fake.sh bunny sleep 600
```

## browser-cloudflare.sh

```bash
E2E_VIDEO_FILE=clip.mp4 bash e2e/video/browser-cloudflare.sh
```

Signs in to the admin, drops the file into a new lesson, waits while the block shows `Processing`, plays
it, saves, then signs in to the student app, plays the lesson and reloads to see playback resume. The
clip must be longer than about eight seconds. Prints a `PASS` line per step and writes
`video-01-admin.png` to `video-09-student-resumed.png` into `E2E_RESULTS_DIR`. A failure writes
`video-failure.png`.

It reads `E2E_API_URL`, `E2E_ADMIN_ORIGIN`, `E2E_STUDENT_ORIGIN`, `E2E_SEED_FILE`, `E2E_RESULTS_DIR` and
`E2E_VIDEO_FILE`, as `e2e/browser.sh` does, and `E2E_READY_TIMEOUT_SECONDS` (default 600) for the
encoding. The seed must have been made with the same student origin.

Nothing in it depends on the provider except that the video must play. The fake cannot serve Cloudflare,
Mux or Bunny playback, because their links point at the provider's own domain. It does serve MediaConvert
playback. To run the script with no account, start the admin and student apps against the API's port, from
`next build` and `next start`, then:

```bash
FAKE_HLS_DIR=/path/to/hls FAKE_AUTO_FINISH_SECONDS=8 E2E_VIDEO_FILE=clip.mp4 \
  bash e2e/video/run-fake.sh mediaconvert bash e2e/video/browser-cloudflare.sh
```

`FAKE_HLS_DIR` holds a playable HLS rendition: `index.m3u8`, a multivariant playlist, and the playlists
and segments it names, all in one folder.

## The fake

`node e2e/video/fake-providers.mjs` listens on `FAKE_PORT` (default 8017). It has no dependency.

| Path                                                    |                                                                                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/cloudflare`, `/mux`, `/bunny`, `/mediaconvert`        | The provider's API and upload endpoints, for the adapter's `*_API_URL` or `_ENDPOINT` variable                                                        |
| `/v/*`, also at `/mediaconvert-cdn/v/*`                 | The CloudFront distribution for MediaConvert: runs `adapters/video-mediaconvert/cloudfront/viewer-request.js`, then serves the object from the bucket |
| `/_harness/`                                            | The upload page                                                                                                                                       |
| `GET /_fake/env/<provider>`                             | The variables that point an API at the fake, as JSON                                                                                                  |
| `GET /_fake/requests?provider=`                         | Every request so far                                                                                                                                  |
| `GET /_fake/uploads/<provider>/<key>`                   | Bytes received, whether the upload is complete, and its SHA-256                                                                                       |
| `POST /_fake/receive` `{provider, key}`                 | Marks the bytes as arrived                                                                                                                            |
| `POST /_fake/progress` `{provider, key, percent}`       | Sets how far the encoding is. Mux reports none.                                                                                                       |
| `POST /_fake/finish` `{provider, key, durationSeconds}` | Finishes the encoding. For MediaConvert, writes the HLS files into the bucket.                                                                        |
| `POST /_fake/fail` `{provider, key, reason}`            | Fails the encoding                                                                                                                                    |
| `POST /_fake/notify` `{provider, key, to}`              | Signs the provider's notification of the video's state and posts it to `to`                                                                           |
| `POST /_fake/probe` `{width, height, rotation, audio}`  | What MediaConvert finds in the next source files                                                                                                      |

`key` is the key the adapter stores. In a path it is URL-encoded.

`FAKE_AUTO_FINISH_SECONDS` finishes every video that long after its bytes arrive. The fake refuses what
the providers document they refuse, such as a chunk of the wrong size, a MediaConvert output side under
32 or over 4096 pixels, or a `ListJobs` page over 20. It does not answer the usage endpoints behind the
daily usage report.

`node e2e/video/mint-ticket.mjs <provider> [bytes]` prints an upload ticket made by the real adapter.
