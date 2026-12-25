import type { UploadNotReadyCode } from "@headless-lms/editor";

import type { UploadStage } from "../hooks/use-upload-file";

import { NOT_READY_HINT } from "../lib/upload-not-ready";

import { Spinner } from "./spinner";

interface UploadState {
  error: string | null;
  isUploading: boolean;
  notReady: UploadNotReadyCode | null;
  processingPercent: number | null;
  stage: UploadStage;
}

interface UploadSource {
  name: string;
  size: number;
}

export function UploadStatus({
  file,
  idle,
  progress,
  upload,
}: {
  file: UploadSource | undefined;
  idle: string;
  progress: number;
  upload: UploadState;
}) {
  return (
    <div className="min-w-0 flex-1 text-muted-foreground text-sm">
      {upload.isUploading && file ? (
        <>
          <div className="truncate">{file.name}</div>
          <div className="mt-1 flex items-center gap-1.5 whitespace-nowrap tabular-nums">
            <div>{formatBytes(file.size)}</div>
            <div>–</div>
            <div className="flex items-center">
              <Spinner className="mr-1 size-3.5" />
              {upload.stage === "processing"
                ? processingLabel(upload.processingPercent)
                : `${progress}%`}
            </div>
          </div>
        </>
      ) : upload.error && upload.notReady ? (
        <>
          <div className="truncate">{file?.name}</div>
          <div className="mt-1 text-pretty break-words">
            {upload.error} {NOT_READY_HINT[upload.notReady]}
          </div>
        </>
      ) : upload.error ? (
        <>
          <div className="truncate">{failedLabel(file)}</div>
          <div className="mt-1 text-pretty break-words text-destructive">{upload.error}</div>
          <div className="mt-1 text-pretty">Choose the file again to retry.</div>
        </>
      ) : (
        <div className="truncate">{idle}</div>
      )}
    </div>
  );
}

export function UploadAnnouncement({
  file,
  upload,
}: {
  file: UploadSource | undefined;
  upload: UploadState;
}) {
  return (
    <div className="sr-only" contentEditable={false} role="status">
      {announcement(file, upload)}
    </div>
  );
}

function announcement(file: UploadSource | undefined, upload: UploadState) {
  if (upload.isUploading && file) {
    return `${upload.stage === "processing" ? "Processing" : "Uploading"} ${file.name}`;
  }
  if (!upload.error) return null;
  return upload.notReady
    ? `${file?.name}. ${upload.error} ${NOT_READY_HINT[upload.notReady]}`
    : `${failedLabel(file)}. ${upload.error}`;
}

function failedLabel(file: UploadSource | undefined) {
  return `Couldn't upload ${file?.name ?? "the file"}`;
}

function processingLabel(percent: number | null) {
  return percent === null ? "Processing" : `Processing ${percent}%`;
}

function formatBytes(
  bytes: number,
  opts: {
    decimals?: number;
    sizeType?: "accurate" | "normal";
  } = {},
) {
  const { decimals = 0, sizeType = "normal" } = opts;

  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  const accurateSizes = ["Bytes", "KiB", "MiB", "GiB", "TiB"];

  if (bytes === 0) return "0 Byte";

  const i = Math.floor(Math.log(bytes) / Math.log(1024));

  return `${(bytes / 1024 ** i).toFixed(decimals)} ${
    sizeType === "accurate" ? (accurateSizes[i] ?? "Bytest") : (sizes[i] ?? "Bytes")
  }`;
}
