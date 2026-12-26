# @headless-lms/adapter-video-mediaconvert

Hosts the videos of a [headless LMS](https://github.com/mdwt/headless-lms) in your own S3 bucket, encoded by [AWS Elemental MediaConvert](https://aws.amazon.com/mediaconvert/) and served by CloudFront. One package holds both sides, and the CloudFront function that guards the stream:

- The browser uploads the original to the storage bucket with one presigned PUT of up to 5 GiB.
- The server has MediaConvert encode it into HLS in the same bucket, tracks the job and signs a token into the path of each playback link.
- The CloudFront function checks that token on every request.

The original stays in the bucket, so the video can also be downloaded.

**The deployment's object storage must be an S3 bucket, reached through `@headless-lms/adapter-storage-s3`.** The MinIO adapter does not work here, not even with an S3 endpoint: on first use it replaces the bucket's policy with its own, which removes CloudFront's access. The reference API does not start with MediaConvert unless `STORAGE_ADAPTER=s3` is set. The host works on the storage bucket itself, so give it the bucket of the storage config.

## Entry points

| Import                                            | Runs in   | Exports                                                                                                                                                                |
| ------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@headless-lms/adapter-video-mediaconvert/server` | Node.js   | `MediaConvertVideoHost`, which implements the `VideoHost` port of `@headless-lms/core/types`, and the type of its config, `MediaConvertConfig`. See [Server](#server). |
| `@headless-lms/adapter-video-mediaconvert/client` | A browser | `upload` and its types. See [Browser upload](#browser-upload).                                                                                                         |

There is no root import: `@headless-lms/adapter-video-mediaconvert` alone resolves to nothing.

The package also ships `cloudfront/viewer-request.js`, the token function of [step 4](#4-the-token-function).

## Install

```sh
pnpm add @headless-lms/adapter-video-mediaconvert
```

Install it in the API's project for the server side, and in each frontend that uploads videos for the browser side.

## Server

The adapter reads no environment itself. The installation's `config.ts` parses env into a `MediaConvertConfig`:

```ts
import type { MediaConvertConfig } from "@headless-lms/adapter-video-mediaconvert/server";

export function loadMediaConvertConfig(bucket: string): MediaConvertConfig {
  const required = (name: string): string => {
    const value = process.env[name];
    if (!value) {
      throw new Error(`${name} is not set`);
    }
    return value;
  };
  const accessKeyId = process.env.STORAGE_ACCESS_KEY;
  const secretAccessKey = process.env.STORAGE_SECRET_KEY;
  return {
    region: required("AWS_MEDIACONVERT_REGION"),
    roleArn: required("AWS_MEDIACONVERT_ROLE_ARN"),
    bucket,
    cdnUrl: required("AWS_MEDIACONVERT_CDN_URL"),
    tokenSecret: required("AWS_MEDIACONVERT_TOKEN_SECRET"),
    jobTemplate: process.env.AWS_MEDIACONVERT_JOB_TEMPLATE || undefined,
    queue: process.env.AWS_MEDIACONVERT_QUEUE || undefined,
    eventsKey: process.env.AWS_MEDIACONVERT_EVENTS_KEY || undefined,
    ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
  };
}
```

`main.ts` constructs the host and passes it to the container. The storage config is an `S3StorageConfig`, and the host works on the same bucket:

```ts
import { S3StorageAdapter } from "@headless-lms/adapter-storage-s3";
import { MediaConvertVideoHost } from "@headless-lms/adapter-video-mediaconvert/server";
import { createContainer } from "@headless-lms/server";
import { loadMediaConvertConfig, loadS3StorageConfig, loadServerConfig } from "./config.js";

const config = loadServerConfig();
const storageConfig = loadS3StorageConfig();
const storage = new S3StorageAdapter(storageConfig);

const container = await createContainer(config, {
  adapters: {
    storage,
    video: new MediaConvertVideoHost(loadMediaConvertConfig(storageConfig.bucket), storage),
  },
});
```

`video` is the active host, the one that takes new uploads. **Keep this host wired while assets remain on it.** After moving to another provider, pass it in `videoHosts` and leave its variables in place. A read of a video whose host is not wired succeeds, but the video comes back without a link: its `url`, `delivery` and `downloadUrl` are null, and lessons, downloads and events leave it out.

## Configuration

| Variable                        | Required | Maps to       | Notes                                                                                                                                    |
| ------------------------------- | -------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `AWS_MEDIACONVERT_REGION`       | yes      | `region`      | The region the jobs run in. Use the bucket's region.                                                                                     |
| `AWS_MEDIACONVERT_ROLE_ARN`     | yes      | `roleArn`     | The role MediaConvert assumes to read and write the bucket.                                                                              |
| `STORAGE_BUCKET`                | yes      | `bucket`      | The storage bucket; pass the storage config's value.                                                                                     |
| `AWS_MEDIACONVERT_CDN_URL`      | yes      | `cdnUrl`      | The CloudFront address the token function serves, such as `https://media.example.com/v`. The host refuses one that does not end in `/v`. |
| `AWS_MEDIACONVERT_TOKEN_SECRET` | yes      | `tokenSecret` | Signs the playback tokens. At least 32 random bytes, and the same value as in the KeyValueStore. The host refuses a shorter one.         |
| `AWS_MEDIACONVERT_JOB_TEMPLATE` | no       | `jobTemplate` | Name of a job template with exactly one HLS output group. See [Job template](#job-template).                                             |
| `AWS_MEDIACONVERT_QUEUE`        | no       | `queue`       | Name or ARN of a queue. Defaults to the template's queue, then the account's default queue.                                              |
| `AWS_MEDIACONVERT_EVENTS_KEY`   | no       | `eventsKey`   | The key EventBridge sends. Without it the host takes no notifications.                                                                   |
| `AWS_MEDIACONVERT_ENDPOINT`     | no       | `endpoint`    | Overrides the MediaConvert endpoint.                                                                                                     |

`credentials` holds the AWS credentials that the MediaConvert calls are made with:
`accessKeyId`, `secretAccessKey` and, for temporary ones, `sessionToken`. Without
it they come from the AWS SDK's default chain (IAM role, `AWS_*` env vars, shared
profile). The reference API passes `STORAGE_ACCESS_KEY` and `STORAGE_SECRET_KEY`
when both are set, the same principal that the S3 adapter uses for the bucket, and
passes nothing when they are not. Whichever principal it is needs the actions in
[step 3](#3-the-apis-credentials).

## Setup

Replace `your-bucket`, `<account>`, `<region>` and the ids with your own.

### 1. The bucket

Set up the bucket as `@headless-lms/adapter-storage-s3` describes, including the
CORS rule that lets browsers PUT to it. A PUT has to start within
`STORAGE_UPLOAD_EXPIRY` seconds of the upload being registered, 300 by default.

### 2. The MediaConvert role

Create a role that MediaConvert can assume:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "mediaconvert.amazonaws.com" },
      "Action": "sts:AssumeRole"
    }
  ]
}
```

Let it read and write the bucket:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::your-bucket/org/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::your-bucket"
    }
  ]
}
```

Its ARN is `AWS_MEDIACONVERT_ROLE_ARN`.

### 3. The API's credentials

The principal that the host calls MediaConvert with, from `credentials` or from the
default chain, needs the MediaConvert calls, and `iam:PassRole` on the role above to
hand it to a job. In the reference API that is the owner of `STORAGE_ACCESS_KEY` when
the storage keys are set:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "mediaconvert:CreateJob",
        "mediaconvert:GetJob",
        "mediaconvert:CancelJob",
        "mediaconvert:ListJobs",
        "mediaconvert:GetJobTemplate",
        "mediaconvert:Probe"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::your-bucket/org/*"
    },
    {
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::<account>:role/<mediaconvert-role>",
      "Condition": {
        "StringEquals": { "iam:PassedToService": "mediaconvert.amazonaws.com" }
      }
    }
  ]
}
```

`ListJobs` finds a running job that was started and never recorded, so that a
video is not encoded and billed twice, and so that deleting it stops its job. The
server does not start when these credentials may not call it.

The storage adapter's credentials need `s3:ListBucket` on the bucket, as its README
says, and that permission decides whether a job starts: before each one the host
looks for a stream that is not there yet, and S3 answers 403 instead of 404 to a
principal without it. At startup the host asks the bucket for one key that no video
has, and the server does not start when that is refused.

`Probe` reads the original's size and tracks before a job starts. The request
names no role, so these credentials need `s3:GetObject` on the originals too.

AWS cancels only a job that still waits in the queue. Deleting a video while it
is transcoded removes its files and then reports an error that names the job:
once that job has ended, delete what it wrote to the video's `hls/` folder. When
the video's job is not recorded and the account has more jobs than the lookup
reads, or the lookup fails, the files are removed too, and the error says that a
running job could not be ruled out. When the job is known and AWS does not say how
it stands, the files are removed too, and the error names the job and says that it
may still be running.

### 4. The token function

The function is `cloudfront/viewer-request.js` in this package. It verifies the
token in the path, refuses any path that could leave the video's folder, and
removes the token before the cache and the bucket see the request. Every other
request is answered with 401.

1. Generate the token secret from at least 32 random bytes, for example with
   `openssl rand -base64 48`, and set it as `AWS_MEDIACONVERT_TOKEN_SECRET`.
   Every viewer holds a token signed with it and can guess at the secret offline,
   and a guessed secret opens the videos of every organization.
2. Create a CloudFront KeyValueStore and put the same value in it under the key
   `video-token-secret`. A KeyValueStore value is at most 1 KB.
3. Create a CloudFront function with the runtime `cloudfront-js-2.0`, associate
   the KeyValueStore with it, paste the file as its code and publish it.

To change the secret, update the KeyValueStore and the variable together. Links
signed with the old secret stop working.

### 5. The distribution

1. Create a distribution with the bucket as its origin and origin access
   control. Do not let it read the bucket yet.
2. Close the default behavior. It reads the same bucket, so an open one serves
   every video without a token. Put the token function on its **viewer request**
   event, which answers 401 to every path outside `/v/`, or restrict viewer
   access to a key group, as the S3 storage adapter's CloudFront setup does.
3. Add a behavior for `/v/*`:
   - allowed methods `GET` and `HEAD`
   - the managed cache policy `CachingOptimized`
   - the token function on the **viewer request** event
   - a response headers policy with CORS on, which allows the methods `GET` and
     `HEAD` from the origins of your apps, such as `https://learn.example.com`.
     Without it no browser plays the stream.
4. Let only that distribution read the bucket. The bucket policy is in the README
   of `@headless-lms/adapter-storage-s3`.
5. Check that the default behavior is closed. Take the playback link of a video
   that plays, `https://media.example.com/v/<token>/org/…/hls/index.m3u8`, and
   request it without `/v/<token>`:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' https://media.example.com/org/…/hls/index.m3u8
   ```

   It must print 401 or 403. If it prints 200, everyone can watch every video.

`AWS_MEDIACONVERT_CDN_URL` is the distribution's domain or your alias, followed
by `/v`.

### 6. Notifications (optional)

Without notifications the server's refresh job finds out that a video is ready.
With them AWS tells the API at once.

1. Pick a long random key and set it as `AWS_MEDIACONVERT_EVENTS_KEY`.
2. In EventBridge, create a connection with API key authorization: the API key
   name is `X-Video-Events-Key` and the value is that key.
3. Create an API destination with that connection, the method `POST` and the
   endpoint `https://<your-api>/api/video-hosts/mediaconvert/notifications`.
4. In the region of the jobs, create a rule on the default event bus with the
   API destination as its target and this pattern:

   ```json
   {
     "source": ["aws.mediaconvert"],
     "detail-type": ["MediaConvert Job State Change"],
     "detail": { "status": ["COMPLETE", "ERROR", "CANCELED"] }
   }
   ```

   The rule's role needs `events:InvokeApiDestination` on the API destination.
   Send the whole event, with no input transformer.

## Browser upload

`upload` sends a video from the page to the storage bucket AWS MediaConvert reads from, in a frontend built for a deployment whose `VIDEO_HOST` is `mediaconvert`. It loads none of the server's code or dependencies.

```ts
import { upload } from "@headless-lms/adapter-video-mediaconvert/client";

await upload(file, ticket, { onProgress, signal });
```

`upload` takes only `put` tickets, and it is the same PUT you could write yourself, with `onProgress` and `signal`. After the upload, call `POST /api/assets/:assetId/confirm`.

The entry also exports the types `UploadTicket`, `UploadOptions`, `VideoUpload`, `UploadError` and `UploadErrorCode`, from [`@headless-lms/video-upload`](https://www.npmjs.com/package/@headless-lms/video-upload).

### The ticket

`ticket` is the response of `POST /api/assets`, passed in as it is. `upload` takes the `put` ticket AWS MediaConvert issues:

| Field       | Value                             |
| ----------- | --------------------------------- |
| `protocol`  | `"put"`                           |
| `uploadUrl` | The presigned link to the bucket. |
| `headers`   | Sent with the PUT.                |

The upload has to start within the deployment's `STORAGE_UPLOAD_EXPIRY`.

### Options

| Option       |                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `onProgress` | Called with fractions that rise, and with 1 only when the upload has succeeded.                            |
| `signal`     | Aborting it stops the upload and rejects with the signal's reason. A signal already aborted sends nothing. |

A request that fails is not retried, and one PUT cannot be resumed: call `upload` again and the file is sent from the first byte. A request that fails while the browser is offline rejects with `upload_interrupted` at once.

### Errors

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

An `upload_unsupported` error says which ticket it was given:

```
@headless-lms/adapter-video-mediaconvert/client uploads with "put" and was given a "<protocol>" ticket: the frontend and the deployment's VIDEO_HOST do not match
```

The `message` is safe to show or log: it never holds the ticket's upload link, headers or metadata. The `cause` can hold the signed upload link. It is the text of the answer, or the browser's error. Do not send it to a third party, such as an error tracker, and log `code`, `status` and `message` in place of the whole error, because a browser's console prints the `cause` too.

An error thrown by `onProgress` neither stops nor fails the upload. It is passed to `reportError`.

## Job template

Without a template the host reads the original's size and tracks, then encodes
H.264 with AAC audio in 6 second segments. The top quality is the original's own
size, with its shorter side at most 1080. Below it come 720 and 480, as far as
they are smaller than the top quality. No side is longer than 4096, the most
MediaConvert encodes in H.264, so a 5760x1080 recording gets a top quality of
4096x768. Nothing is scaled up, so a 640x360 video gets one quality. A phone
video is turned the way it was filmed, and a video without sound gets no audio.
When the size cannot be read, the host asks for one stream at the original's
size.

MediaConvert encodes no side under 32 pixels. Without a template, a video that is
too small or too narrow for that, such as 30x30 or 5000x30, becomes `failed` with
a reason that names its size, and no job starts.

With `jobTemplate` the template decides the encoding, the acceleration, the
priority and the queue, and its outputs are used as they are, whatever the
original's size and tracks. The host sets the input file, and the destination of
the HLS output group: `org/<orgId>/video/<assetId>/hls/index` in the storage
bucket. It also turns off that group's progressive manifest, because a manifest
in the bucket means that the video is ready. A template without an input gets the
host's own: the original's audio, and the rotation of a phone video. The server
does not start on a template that is missing or that does not have exactly one
HLS output group.

**Other output groups keep the template's own destination.** Every video of every
organization is written to that same place, and deleting a video never clears it.

**A silent video fails on a template whose outputs ask for audio.** MediaConvert
ends the job with error 1021, and the admin sees the video as failed with a
message such as "No audio frames decoded on [selector-(Audio Selector
1)-track-1-drc]". Leave the template out, or upload the video with an audio track.

## Quotas

AWS limits how often each operation may be called, per account and region:

| Operation        | Requests a second | Burst |
| ---------------- | ----------------- | ----- |
| `ListJobs`       | 2                 | 100   |
| `GetJob`         | 2                 | 100   |
| `CancelJob`      | 2                 | 100   |
| `GetJobTemplate` | 2                 | 100   |
| `CreateJob`      | 5                 | 100   |
| `Probe`          | 5                 | 100   |

Confirming or refreshing a video whose job is not known yet costs two `ListJobs`
calls on an account with at most 20 waiting and 20 running jobs, and at most ten.
The AWS SDK may send each call up to three times, because it tries a throttled
one again. If it finds no job, one `CreateJob` follows, and one `Probe` when
there is no job template. With a template each such confirm or refresh also costs
one `GetJobTemplate`. A video whose job is known costs one `GetJob` for each refresh,
and one whose stream is found in the bucket costs nothing.

**Heavy throttling can lead to a second encode of one video.** The lookup ends
after 10 seconds. When its pages are throttled and succeed only on a later try,
it can end before it has reached the video's running job, and another job starts.

When a call is still throttled after the SDK's tries, the API's log has
`MediaConvert's request rate was exceeded: <operation>`. What follows depends on
what asked:

- **Confirm or refresh:** the video stays as it is, and the refresh job asks again.
- **Delete:** the asset is already gone and nothing asks again, so the error is
  logged once. Only the job that removes the videos of a deleted organization runs
  again, on an engine that retries. The files are deleted, unless the storage itself fails, which the
  error then says. The error names the video's storage key. When the lookup of the
  video's job was throttled, it says that a running job could not be ruled out.
  When reading a known job was throttled, it names the job and says that it may
  still be running. A job that still runs is named too, with the reason when its
  `CancelJob` was throttled or refused; AWS's refusal to cancel a job that has
  already started is not repeated as a reason. Such a job can write output back:
  remove the folder `org/<orgId>/video/<assetId>/` by hand once it has ended.
- **Startup:** the server does not start. It reads the job template, if there is
  one, calls `ListJobs` once and asks the bucket for one key, and any failure of these
  stops it: a refusal, a timeout, an exceeded rate or a connection that fails.

All six quotas can be raised: see "AWS Elemental MediaConvert endpoints and quotas" in the
[AWS General Reference](https://docs.aws.amazon.com/general/latest/gr/mediaconvert.html).

## Troubleshooting

A video that MediaConvert cannot encode becomes `failed`, with the error code and
message of the job.

| Error | Means                                                                                                                                                                                                         | Do                                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1021  | MediaConvert found no audio in the file, and the job asked for it. This happens with a template that asks for audio, and with a silent file whose tracks could not be read before the job.                    | Upload the video with an audio track, or export it again as an MP4.                                                           |
| 1040  | The job's settings do not fit the file, for example "Invalid resolution [640 x 1159], only even values are supported". Without a template this happens when the file's size could not be read before the job. | Export the video again as an H.264 MP4 with an even width and height, and upload that. With a template, correct its settings. |

`MediaConvert timed out: <operation>` in the API's log means that AWS did not
answer a request within 10 seconds, or did not accept a connection within 5. The
AWS SDK tries again before the error is logged. A connection that is reset before
AWS answers gives the same message, after three immediate attempts. A `client`
that you pass to the host yourself keeps its own timeouts.

`MediaConvert could not be reached for <operation>: <reason>` means that the
request got no answer because no connection was made or the request could not be
sent, and gives the reason, such as a refused connection, a host name that does not
resolve, or AWS credentials that were not found. Check the server's network, its
region and its credentials.

`MediaConvert refused <operation>: <message>` means that AWS answered the request
with an error, and gives AWS's own message. After `MediaConvert refused CreateJob`
the video stays waiting after its upload. The admin sees no reason, only the API's
log has it. The refresh job asks again every 15 minutes, so the video recovers by
itself once the role, the queue or the job template is corrected.

`The API's AWS credentials may not call mediaconvert:ListJobs` at startup means
that the policy in [step 3](#3-the-apis-credentials) is not in place.

`The storage adapter's AWS credentials may not look for a file in the bucket <bucket>`
at startup means that they lack `s3:ListBucket` on the bucket or `s3:GetObject` on
its objects. `The storage bucket <bucket> could not be read: <reason>` gives any other
failure of the same check.

## Documentation

- [AWS MediaConvert](https://headless-lms.dev/docs/video-hosting/mediaconvert): the full setup, limits and cost
- [Video hosting](https://headless-lms.dev/docs/video-hosting): how a video goes from upload to playback on any host
- [Change the video host](https://headless-lms.dev/docs/video-hosting/changing-provider)
