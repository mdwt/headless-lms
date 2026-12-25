# @headless-lms/adapter-storage-s3

AWS S3 implementation of the `ObjectStorage` port from `@headless-lms/core/types`.
The bucket must already exist. Everything in it is private except the `public/`
prefix, which holds the images the API serves publicly (profile photos and the
thumbnails and covers of published items); private files are reached through
signed URLs, presigned on S3 or, with `cloudFront` set, signed for a CloudFront
distribution in front of the bucket. Also works against S3-compatible stores via `endpoint` + `forcePathStyle`.

The adapter reads no environment itself — the installation's `config.ts` parses
env into an `S3StorageConfig` and injects the constructed adapter:

```ts
import { S3StorageAdapter } from "@headless-lms/adapter-storage-s3";

const container = await createContainer(config, {
  adapters: { storage: new S3StorageAdapter(storageConfig) },
});
```

Omit `accessKeyId`/`secretAccessKey` to use the default AWS credential chain
(IAM role, env vars, shared profile).

## Bucket setup

The adapter never creates buckets — bucket creation needs `s3:CreateBucket`
permissions and region constraints the app credentials should not have. Create
the bucket once (console, CLI, or IaC); everything the app does is object-level.

1. Create a bucket. Let anyone read `public/*` and nothing else, either with a
   bucket policy:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": "*",
         "Action": "s3:GetObject",
         "Resource": "arn:aws:s3:::your-bucket/public/*"
       }
     ]
   }
   ```

   For the policy to work, turn off two Block Public Access settings for this
   bucket: `BlockPublicPolicy` ("Block public access to buckets and objects
   granted through new public bucket or access point policies") and
   `RestrictPublicBuckets` ("Block public and cross-account access to buckets
   and objects through any public bucket or access point policies"). With the
   second one on, S3 accepts the policy and anonymous reads of `public/*` still
   get 403. The Block Public Access settings of the account, and of the
   organization if it has one, must allow this too. Leave the two ACL settings
   on.

   Or keep the bucket private and serve `public/*` through a CDN such as
   CloudFront with origin access control. Point `publicBaseUrl` at whichever
   origin serves it. Public copies are written with
   `Cache-Control: public, max-age=31536000, immutable`; a new image is a new key.

2. Grant the app credentials `s3:PutObject`, `s3:GetObject` and
   `s3:DeleteObject` on `arn:aws:s3:::your-bucket/*`, and `s3:ListBucket` on
   `arn:aws:s3:::your-bucket` (the hourly sweep lists stray member uploads).
   Either an IAM user with access keys, or an IAM role when running on AWS
   (then omit the keys).
3. Add a CORS rule — browsers upload directly to the presigned URL:

   ```json
   [
     {
       "AllowedOrigins": ["https://your-app.com"],
       "AllowedMethods": ["PUT", "GET"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3000
     }
   ]
   ```

4. Set `STORAGE_ADAPTER=s3`, `STORAGE_REGION`, `STORAGE_BUCKET`, and optionally
   the keys. Leave `STORAGE_ENDPOINT` and `STORAGE_FORCE_PATH_STYLE` unset for
   real AWS.

## Serving through CloudFront

Without `cloudFront`, a private file's link is a presigned S3 URL. With it, the
link is a CloudFront signed URL on your distribution, so files are served and
cached at the edge while the bucket stays private. The API signs each link
locally when it returns the file; nothing calls AWS per file.

1. Create a distribution with the bucket as its origin and origin access
   control, and let only that distribution read the bucket:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": { "Service": "cloudfront.amazonaws.com" },
         "Action": "s3:GetObject",
         "Resource": "arn:aws:s3:::your-bucket/*",
         "Condition": {
           "StringEquals": {
             "AWS:SourceArn": "arn:aws:cloudfront::<account>:distribution/<distribution-id>"
           }
         }
       }
     ]
   }
   ```

2. Create a public key and a key group holding it. Keep the private key for
   the adapter.
3. Add a `public/*` behavior with no viewer restriction, for public images.
4. On the default behavior, restrict viewer access to the key group, and use a
   cache policy whose cache key holds only the query strings
   `response-content-disposition` and `response-cache-control`. Those two are
   forwarded to S3, which answers with them; the signature parameters stay out
   of the key, so one viewer's request fills the edge cache for every viewer,
   and CloudFront still checks the signature on every request. Use the managed
   `CORS-S3Origin` origin request policy so the bucket's CORS rule answers
   browser fetches.
5. Pass `cloudFront: { url, keyPairId, privateKey }`, where `url` is the
   distribution's origin (its domain or your alias). `publicBaseUrl` defaults to
   the same origin. The private key is an RSA 2048 or ECDSA P-256
   (`prime256v1`) key in PEM. The reference installation refuses to start with
   any other key.

Every private file is served with `Cache-Control: public, max-age=31536000,
immutable`: an asset's bytes never change under its key, so the edge keeps
it.

## Limits

`stat`, `list` and `remove` are given up after 10 seconds each, the SDK's own
retries and every page of a `list` included, with an error that names the
operation, such as `S3 did not answer in 10 s: stat`. Copying an object has no
such limit, because S3 answers only when the copy is made, and signing a link
calls nothing.

## Path style

S3 has two URL formats: virtual-hosted style (`https://bucket.s3.amazonaws.com/key`,
the AWS default) and path style (`https://s3.amazonaws.com/bucket/key`).
S3-compatible stores typically run on one hostname with no per-bucket DNS, so
the bucket name cannot be a subdomain — they need path style. Set
`STORAGE_FORCE_PATH_STYLE=true` only in that case.

## Environment variables (reference installation)

`apps/api` wires this adapter when `STORAGE_ADAPTER=s3`. When `STORAGE_ADAPTER`
is unset or `minio`, it wires the MinIO adapter.

| Variable                         | Required | Maps to                 | Notes                                                                                                                                                                    |
| -------------------------------- | -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `STORAGE_ADAPTER`                | yes      |                         | `s3`. The default is `minio`.                                                                                                                                            |
| `STORAGE_REGION`                 | yes      | `region`                |                                                                                                                                                                          |
| `STORAGE_BUCKET`                 | yes      | `bucket`                | Must exist; kept private.                                                                                                                                                |
| `STORAGE_ACCESS_KEY`             | no       | `accessKeyId`           | Omit for the default credential chain.                                                                                                                                   |
| `STORAGE_SECRET_KEY`             | no       | `secretAccessKey`       | Omit for the default credential chain.                                                                                                                                   |
| `STORAGE_ENDPOINT`               | no       | `endpoint`              | Full URL, for S3-compatible stores.                                                                                                                                      |
| `STORAGE_FORCE_PATH_STYLE`       | no       | `forcePathStyle`        | `"true"` / `"false"`.                                                                                                                                                    |
| `STORAGE_UPLOAD_EXPIRY`          | no       | `uploadExpirySeconds`   | Default 300. Stray member uploads older than this are swept.                                                                                                             |
| `STORAGE_PUBLIC_URL`             | no       | `publicBaseUrl`         | Origin serving `public/*`, such as `https://cdn.example.com` or `https://your-bucket.s3.amazonaws.com`. Required unless the CloudFront url is set, which it defaults to. |
| `STORAGE_CLOUDFRONT_URL`         | no       | `cloudFront.url`        | Origin of the distribution in front of the bucket. Set all three CloudFront variables or none.                                                                           |
| `STORAGE_CLOUDFRONT_KEY_PAIR_ID` | no       | `cloudFront.keyPairId`  | Id of the public key in the distribution's trusted key group.                                                                                                            |
| `STORAGE_CLOUDFRONT_PRIVATE_KEY` | no       | `cloudFront.privateKey` | PEM private key of that public key, RSA 2048 or ECDSA P-256, with real line breaks or `\n`. Any other key stops the API at startup.                                      |
