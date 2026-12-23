import { toast } from "sonner";

import type { EditorMediaKind, UploadNotReadyCode } from "@headless-lms/editor";

import type { UploadedFile, UploadHandler, UploadStage } from "../hooks/use-upload-file";

import { uploadNotReady } from "./upload-not-ready";

export interface UploadRun {
  error: string | null;
  isUploading: boolean;
  notReady: UploadNotReadyCode | null;
  processingPercent: number | null;
  progress: number;
  stage: UploadStage;
  uploadedFile: UploadedFile | undefined;
  uploadingFile: File | undefined;
}

export const IDLE_UPLOAD: UploadRun = {
  error: null,
  isUploading: false,
  notReady: null,
  processingPercent: null,
  progress: 0,
  stage: "uploading",
  uploadedFile: undefined,
  uploadingFile: undefined,
};

export interface UploadCallbacks {
  onUploadComplete?: (file: UploadedFile) => void;
  onUploadError?: (error: unknown) => void;
}

export async function runUpload(
  file: File,
  kind: EditorMediaKind,
  handler: UploadHandler | null,
  patch: (change: Partial<UploadRun>) => void,
  { onUploadComplete, onUploadError }: UploadCallbacks,
  signal: AbortSignal,
): Promise<UploadedFile | undefined> {
  patch({
    isUploading: true,
    stage: "uploading",
    processingPercent: null,
    error: null,
    notReady: null,
    uploadingFile: file,
  });

  try {
    const uploadedFile = handler
      ? await handler(file, {
          kind,
          onProgress: (fraction) => patch({ progress: wholePercent(fraction * 100) }),
          onStage: (stage, percent) =>
            patch({
              stage,
              processingPercent:
                stage === "processing" && percent != null ? wholePercent(percent) : null,
            }),
          signal,
        })
      : keepLocally(file);
    if (signal.aborted) return undefined;

    patch({ uploadedFile });
    onUploadComplete?.(uploadedFile);
    return uploadedFile;
  } catch (cause) {
    if (signal.aborted) return undefined;

    const error = getErrorMessage(cause);
    const notReady = uploadNotReady(cause);
    patch({ error, notReady });
    if (notReady) toast.info(error);
    else toast.error(error);
    onUploadError?.(cause);
    return undefined;
  } finally {
    patch({ progress: 0, isUploading: false, uploadingFile: undefined });
  }
}

function keepLocally(file: File): UploadedFile {
  toast.warning("Uploads are not configured; this file is not persisted.");
  return {
    id: "",
    name: file.name,
    size: file.size,
    type: file.type,
    url: URL.createObjectURL(file),
    delivery: "file",
  };
}

function wholePercent(percent: number) {
  return Math.min(Math.round(percent), 100);
}

export function getErrorMessage(err: unknown) {
  if (err instanceof Error && err.message.length > 0) return err.message;

  return "Something went wrong, please try again later.";
}
