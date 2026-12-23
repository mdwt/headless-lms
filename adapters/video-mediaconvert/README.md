# @headless-lms/adapter-video-mediaconvert

AWS MediaConvert implementation of the `VideoHost` port from
`@headless-lms/core/types`. The host id is `mediaconvert`.

The host is storage-first: the browser uploads the original to the storage
bucket with one presigned PUT of up to 5 GiB, MediaConvert encodes it into HLS
in the same bucket, and CloudFront serves the stream. A CloudFront function
checks a signed token in the path of every request. The original stays in the
bucket, so the video can also be downloaded.

**The deployment's object storage must be an S3 bucket.** Use
`@headless-lms/adapter-storage-s3`, or the MinIO adapter with an S3 endpoint.
The host works on the storage bucket itself, so give it the bucket of the
storage config.

The adapter reads no environment itself. The installation's `config.ts` parses
env into a `MediaConvertConfig`, and `main.ts` constructs the host with the
storage adapter:

```ts
// config.ts
import type { MediaConvertConfig } from "@headless-lms/adapter-video-mediaconvert";

export function loadMediaConvertConfig(bucket: string): MediaConvertConfig {
  const required = (name: string): string => {
    const value = process.env[name];
    if (!value) {
      throw new Error(`${name} is not set`);
    }
    return value;
  };
  return {
    region: required("AWS_MEDIACONVERT_REGION"),
    roleArn: required("AWS_MEDIACONVERT_ROLE_ARN"),
    bucket,
    cdnUrl: required("AWS_MEDIACONVERT_CDN_URL"),
    tokenSecret: required("AWS_MEDIACONVERT_TOKEN_SECRET"),
    jobTemplate: process.env.AWS_MEDIACONVERT_JOB_TEMPLATE || undefined,
    queue: process.env.AWS_MEDIACONVERT_QUEUE || undefined,
    eventsKey: process.env.AWS_MEDIACONVERT_EVENTS_KEY || undefined,
  };
}
```

```ts
// main.ts
import { S3StorageAdapter } from "@headless-lms/adapter-storage-s3";
import { MediaConvertVideoHost } from "@headless-lms/adapter-video-mediaconvert";

const storage = new S3StorageAdapter(storageConfig);

const container = await createContainer(config, {
  adapters: {
    storage,
    video: new MediaConvertVideoHost(loadMediaConvertConfig(storageConfig.bucket), storage),
  },
});
```

**Keep this host wired while assets remain on it.** To move new uploads to
another provider, make that one `video` and pass this host in `videoHosts`. A
read of a video whose host is not wired fails.

## Configuration

| Variable                        | Required | Maps to       | Notes                                                                                                  |
| ------------------------------- | -------- | ------------- | ------------------------------------------------------------------------------------------------------ |
| `AWS_MEDIACONVERT_REGION`       | yes      | `region`      | The region the jobs run in. Use the bucket's region.                                                   |
| `AWS_MEDIACONVERT_ROLE_ARN`     | yes      | `roleArn`     | The role MediaConvert assumes to read and write the bucket.                                            |
| `STORAGE_BUCKET`                | yes      | `bucket`      | The storage bucket; pass the storage config's value.                                                   |
| `AWS_MEDIACONVERT_CDN_URL`      | yes      | `cdnUrl`      | The CloudFront address the token function serves, such as `https://media.example.com/v`. Ends in `/v`. |
| `AWS_MEDIACONVERT_TOKEN_SECRET` | yes      | `tokenSecret` | Signs the playback tokens. The same value as in the KeyValueStore, at most 1 KB.                       |
| `AWS_MEDIACONVERT_JOB_TEMPLATE` | no       | `jobTemplate` | Name of a job template with exactly one HLS output group. See [Job template](#job-template).           |
| `AWS_MEDIACONVERT_QUEUE`        | no       | `queue`       | Name or ARN of a queue. Defaults to the template's queue, then the account's default queue.            |
| `AWS_MEDIACONVERT_EVENTS_KEY`   | no       | `eventsKey`   | The key EventBridge sends. Without it the host takes no notifications.                                 |

`endpoint` overrides the MediaConvert endpoint and has no variable.

AWS credentials come from the default chain (IAM role, env vars, shared
profile).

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

The credentials the API runs with need the MediaConvert calls, and
`iam:PassRole` on the role above to hand it to a job:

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
        "mediaconvert:StartJobsQuery",
        "mediaconvert:GetJobsQueryResults",
        "mediaconvert:GetJobTemplate"
      ],
      "Resource": "*"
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

The two query actions find a job that was started and never recorded, so that a
video is not encoded and billed twice, and so that deleting it stops its job.

AWS cancels only a job that still waits in the queue. Deleting a video while it
is transcoded removes its files and then reports an error that names the job:
once that job has ended, delete what it wrote to the video's `hls/` folder.

### 4. The token function

The function is `cloudfront/viewer-request.js` in this package. It verifies the
token in the path, refuses any path that could leave the video's folder, and
removes the token before the cache and the bucket see the request. Every other
request is answered with 401.

1. Create a CloudFront KeyValueStore and put the token secret in it under the
   key `video-token-secret`. The value is `AWS_MEDIACONVERT_TOKEN_SECRET`.
2. Create a CloudFront function with the runtime `cloudfront-js-2.0`, associate
   the KeyValueStore with it, paste the file as its code and publish it.

To change the secret, update the KeyValueStore and the variable together. Links
signed with the old secret stop working.

### 5. The distribution

1. Create a distribution with the bucket as its origin and origin access
   control, and let only that distribution read the bucket. The bucket policy is
   in the README of `@headless-lms/adapter-storage-s3`.
2. Add a behavior for `/v/*`:
   - allowed methods `GET` and `HEAD`
   - the managed cache policy `CachingOptimized`
   - the token function on the **viewer request** event
   - a response headers policy with CORS on, which allows the methods `GET` and
     `HEAD` from the origins of your apps, such as `https://learn.example.com`.
     Without it no browser plays the stream.
3. Close the default behavior. It reads the same bucket, so an open one serves
   every video without a token. Restrict viewer access to a key group, as the S3
   storage adapter's CloudFront setup does, or put the token function on it too,
   which answers 401 to every path outside `/v/`.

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

## Job template

Without a template the host encodes H.264 with AAC audio at 1080p, 720p and
480p, in 6 second segments. The width follows the source, and a phone video is
turned the way it was filmed.

With `jobTemplate` the template decides the encoding, the acceleration, the
priority and the queue. The host sets the input, and the destination of the HLS
output group: `org/<orgId>/video/<assetId>/hls/index` in the storage bucket. The
server does not start on a template that is missing or that does not have exactly
one HLS output group.
