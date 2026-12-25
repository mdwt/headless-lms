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
