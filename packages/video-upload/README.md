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
```

## Implementations

Each one exports `upload: VideoUpload` and re-exports the three types. A frontend is built for one provider and imports `upload` from that provider's package.

| Package                                   | Provider          |
| ----------------------------------------- | ----------------- |
| `@headless-lms/video-upload-cloudflare`   | Cloudflare Stream |
| `@headless-lms/video-upload-mux`          | Mux               |
| `@headless-lms/video-upload-bunny`        | Bunny Stream      |
| `@headless-lms/video-upload-mediaconvert` | AWS MediaConvert  |
