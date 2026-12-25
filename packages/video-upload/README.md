# @headless-lms/video-upload

The interface behind every browser video upload of the [headless LMS](https://github.com/mdwt/headless-lms). The package holds types only: it has no code that runs. Each video provider's package implements it and re-exports the types, so a frontend that uploads to one provider needs only that package. Install this one to write code that works with any provider's `upload`, or to implement an upload for another provider.

## Install

```sh
pnpm add @headless-lms/video-upload
```

## The types

```ts
export type UploadTicket =
  | { protocol: "put"; uploadUrl: string; headers: Record<string, string> }
  | { protocol: "chunked-put"; uploadUrl: string; chunkSize: number }
  | {
      protocol: "tus";
      uploadUrl: string;
      create: boolean;
      headers: Record<string, string>;
      metadata: Record<string, string>;
      chunkSize: number | null;
    };

export interface UploadOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export type VideoUpload = (file: Blob, ticket: UploadTicket, opts?: UploadOptions) => Promise<void>;

export type UploadErrorCode = "upload_refused" | "upload_interrupted" | "upload_unsupported";

export interface UploadError extends Error {
  code: UploadErrorCode;
  status?: number;
}
```

An `UploadTicket` is the response of `POST /api/assets`, which the server returns for each file it registers:

| `protocol`    | Issued by                                                                   | How the file is sent                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `put`         | Object storage and AWS MediaConvert, and every file that is no hosted video | One PUT of the whole file, with `headers`.                                                                                                               |
| `chunked-put` | Mux                                                                         | PUTs of `chunkSize` bytes in order, each with a `Content-Range` header.                                                                                  |
| `tus`         | Cloudflare Stream and Bunny Stream                                          | The [tus](https://tus.io) protocol. With `create`, the browser creates the upload at `uploadUrl` with `metadata`; without it, the server has created it. |

## Use the types

A function that takes any provider's `upload`:

```ts
import type { UploadError, UploadTicket, VideoUpload } from "@headless-lms/video-upload";

export async function send(
  upload: VideoUpload,
  file: File,
  ticket: UploadTicket,
  signal: AbortSignal,
): Promise<UploadError | null> {
  try {
    await upload(file, ticket, { signal });
    return null;
  } catch (error) {
    signal.throwIfAborted();
    return error as UploadError;
  }
}
```

## What an implementation keeps to

- `onProgress` gets fractions that rise, and 1 only when the upload has succeeded. An error it throws neither stops nor fails the upload.
- An aborted `signal` stops the upload and rejects with the signal's reason.
- Every other failure rejects with an `UploadError`:

  | `code`               | When                                                              |
  | -------------------- | ----------------------------------------------------------------- |
  | `upload_refused`     | The host answered with a status of 400 or more, held in `status`. |
  | `upload_interrupted` | There was no answer the page could use.                           |
  | `upload_unsupported` | The ticket is for another provider's package. Nothing is sent.    |

- The error's `message` is safe to show or log. Its `cause` can hold the signed upload link, so do not send it to a third party.
- A package whose provider can resume an upload (Cloudflare Stream, Mux, Bunny Stream) pauses while the browser reports that it is offline.

## Implementations

Each provider's package has a `/client` entry that exports `upload: VideoUpload` and re-exports the five types. A frontend is built for one provider and imports `upload` from that provider's package:

```ts
import { upload } from "@headless-lms/adapter-video-cloudflare/client";
```

| Import                                            | Provider          |
| ------------------------------------------------- | ----------------- |
| `@headless-lms/adapter-video-cloudflare/client`   | Cloudflare Stream |
| `@headless-lms/adapter-video-mux/client`          | Mux               |
| `@headless-lms/adapter-video-bunny/client`        | Bunny Stream      |
| `@headless-lms/adapter-video-mediaconvert/client` | AWS MediaConvert  |

The `/server` entry of the same package is the provider's video host, for the API.

## Documentation

- [Uploading from a frontend](https://headless-lms.dev/docs/video-hosting/uploads#uploading-from-a-frontend)
- [The ticket and its protocols](https://headless-lms.dev/docs/video-hosting/uploads#the-ticket-and-its-protocols)
- [When an upload fails](https://headless-lms.dev/docs/video-hosting/uploads#when-an-upload-fails)
