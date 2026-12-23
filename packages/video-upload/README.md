# @headless-lms/video-upload

The upload interface every [headless LMS](https://github.com/mdwt/headless-lms) video upload package implements. The package holds types only: it has no code that runs.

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

Each one exports `upload: VideoUpload` and re-exports the five types. A frontend is built for one provider and imports `upload` from that provider's package.

| Package                                   | Provider          |
| ----------------------------------------- | ----------------- |
| `@headless-lms/video-upload-cloudflare`   | Cloudflare Stream |
| `@headless-lms/video-upload-mux`          | Mux               |
| `@headless-lms/video-upload-bunny`        | Bunny Stream      |
| `@headless-lms/video-upload-mediaconvert` | AWS MediaConvert  |
