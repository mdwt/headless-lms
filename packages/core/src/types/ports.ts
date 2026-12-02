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
  /**
   * Display name for the From line. Transports keep the installation's sender
   * address and use this name when set; without it they keep the configured sender.
   */
  fromName?: string;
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
  list(prefix: string): Promise<StoredObjectInfo[]>;
  copy(input: { from: string; to: string }): Promise<void>;
  publish(input: { from: string; to: string }): Promise<void>;
  publicUrl(key: string): string;
  /** Permanently remove an object. */
  remove(key: string): Promise<void>;
}

export const PUBLIC_PREFIX = 'public/';
export const PUBLIC_CACHE_CONTROL = 'public, max-age=31536000, immutable';
