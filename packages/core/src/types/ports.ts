// Deployment-swappable ports, implemented by @headless-lms/adapter-* packages.

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
  /** A logger whose every entry carries `bindings` (call-site meta wins on key clash). */
  child(bindings: Record<string, unknown>): Logger;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** Optional rendered HTML body; transports fall back to text when absent. */
  html?: string;
  fromName?: string;
  /** Stable per delivery. Transports that can deduplicate a retry send it. */
  idempotencyKey?: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

// --- Object storage (S3-compatible, opaque keys) ----------------------------

/** A presigned URL the browser uses to PUT a file straight to the store. */
export interface PresignedUpload {
  url: string;
  method: 'PUT';
  key: string;
  expiresInSeconds: number;
  /** Headers the client must send on the PUT (e.g. Content-Type). */
  headers: Record<string, string>;
}

export interface StoredObjectInfo {
  key: string;
  size: number;
  contentType?: string;
  lastModified?: string;
}

export interface PresignDownloadInput {
  key: string;
  expiresInSeconds: number;
  /** Force a download with this filename (Content-Disposition: attachment). */
  downloadFilename?: string;
}

export interface ObjectStorage {
  readonly uploadExpirySeconds: number;
  /** Presigned URL for a direct browser upload (temporary, expiring). */
  presignUpload(input: {
    key: string;
    contentType?: string;
    expiresInSeconds?: number;
  }): Promise<PresignedUpload>;
  /** Signed URL to a private object, served with PUBLIC_CACHE_CONTROL. */
  presignDownload(input: PresignDownloadInput): Promise<string>;
  /** Object metadata, or null if it does not exist. */
  stat(key: string): Promise<StoredObjectInfo | null>;
  /** Up to the first `length` bytes of an object; fewer when the object is shorter. */
  readStart(key: string, length: number): Promise<Uint8Array>;
  list(prefix: string): Promise<StoredObjectInfo[]>;
  copy(input: { from: string; to: string }): Promise<void>;
  publish(input: { from: string; to: string }): Promise<void>;
  publicUrl(key: string): string;
  /** Permanently remove an object. */
  remove(key: string): Promise<void>;
}

export const PUBLIC_PREFIX = 'public/';
export const PUBLIC_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export interface VideoHost {
  readonly id: string;
  createUpload(input: VideoUploadInput): Promise<VideoUploadPlan>;
  uploaded(video: HostedVideo): Promise<VideoStatus>;
  status(video: HostedVideo): Promise<VideoStatus>;
  playback(
    key: string,
    input: { expiresInSeconds: number; filename?: string },
  ): Promise<VideoPlayback>;
  download?(key: string, input: { expiresInSeconds: number; filename: string }): Promise<string>;
  remove(key: string): Promise<void>;
  notification?(request: VideoNotificationRequest): Promise<VideoNotification | null>;
  check?(): Promise<VideoHostCheck | void>;
  usage?(input: { orgIds: string[]; from: Date; to: Date }): Promise<Record<string, VideoUsage>>;
}

export interface VideoHostCheck {
  unchecked: string[];
}

export interface VideoUploadInput {
  orgId: string;
  assetId: string;
  filename: string;
  contentType: string;
  size: number;
  storageKey: string;
}

export interface VideoUploadPlan {
  key: string;
  upload: UploadInstruction;
}

export interface HostedVideo {
  orgId: string;
  assetId: string;
  key: string;
}

export type UploadInstruction =
  | { protocol: 'put'; url: string; headers: Record<string, string>; expiresInSeconds: number }
  | { protocol: 'chunked-put'; url: string; chunkSize: number; expiresInSeconds: number }
  | {
      protocol: 'tus';
      url: string;
      create: boolean;
      headers: Record<string, string>;
      metadata: Record<string, string>;
      chunkSize: number | null;
      expiresInSeconds: number;
    };

export type VideoStatus =
  | { state: 'awaiting-upload' }
  | { state: 'processing'; key?: string; percent?: number }
  | {
      state: 'ready';
      key?: string;
      size?: number;
      contentType?: string;
      durationSeconds: number | null;
    }
  | { state: 'failed'; stage: 'upload' | 'processing' | 'missing'; reason: string; code?: string };

export interface VideoPlayback {
  url: string;
  delivery: 'file' | 'hls';
}

export interface VideoNotificationRequest {
  headers: Record<string, string | undefined>;
  rawBody: Buffer;
}

export type VideoNotification = { orgId: string; assetId: string } | { key: string };

export class InvalidVideoNotificationError extends Error {
  constructor(readonly reason: 'signature' | 'malformed') {
    super(reason);
  }
}

export class VideoUploadRefusedError extends Error {}

export interface VideoUsage {
  deliveredSeconds: number | null;
  storedSeconds: number | null;
  storedBytes: number | null;
}
