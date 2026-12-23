"use client";

// Host-provided uploads. The app embedding the editor supplies an
// `UploadHandler` wired to its own media API (for the LMS admin:
// POST /api/assets → presigned PUT to storage → POST /api/assets/:id/confirm).
// Media components consume it through `useUploadFile`. Without a handler the file is
// kept as a local object URL so the editor still works in demos — but nothing
// is persisted.

import { createContext, useContext, useState, type ReactNode } from "react";
import { toast } from "sonner";

import type { EditorMediaKind, UploadNotReadyCode } from "@headless-lms/editor";

import { uploadNotReady } from "../lib/upload-not-ready";

export interface UploadedFile {
  /** Host-side asset id (empty for local object-URL fallbacks). */
  id: string;
  name: string;
  size: number;
  type: string;
  url: string;
  delivery: "file" | "hls";
}

export type UploadStage = "uploading" | "processing";

export type UploadHandler = (
  file: File,
  opts: {
    kind: EditorMediaKind;
    onProgress: (fraction: number) => void;
    onStage: (stage: UploadStage, percent?: number | null) => void;
  },
) => Promise<UploadedFile>;

const UploadContext = createContext<UploadHandler | null>(null);

export function UploadProvider({
  children,
  uploadFile,
}: {
  children: ReactNode;
  uploadFile: UploadHandler | null;
}) {
  return <UploadContext.Provider value={uploadFile}>{children}</UploadContext.Provider>;
}

interface UseUploadFileProps {
  onUploadComplete?: (file: UploadedFile) => void;
  onUploadError?: (error: unknown) => void;
}

export function useUploadFile({ onUploadComplete, onUploadError }: UseUploadFileProps = {}) {
  const handler = useContext(UploadContext);
  const [uploadedFile, setUploadedFile] = useState<UploadedFile>();
  const [uploadingFile, setUploadingFile] = useState<File>();
  const [progress, setProgress] = useState<number>(0);
  const [stage, setStage] = useState<UploadStage>("uploading");
  const [processingPercent, setProcessingPercent] = useState<number | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState<UploadNotReadyCode | null>(null);

  async function uploadFile(file: File, kind: EditorMediaKind) {
    setIsUploading(true);
    setStage("uploading");
    setProcessingPercent(null);
    setError(null);
    setUploadingFile(file);

    try {
      let result: UploadedFile;

      if (handler) {
        result = await handler(file, {
          kind,
          onProgress: (fraction) => setProgress(Math.min(Math.round(fraction * 100), 100)),
          onStage: (next, percent) => {
            setStage(next);
            setProcessingPercent(
              next === "processing" && percent != null ? Math.min(Math.round(percent), 100) : null,
            );
          },
        });
      } else {
        // No host uploader configured — keep the file locally so the editor
        // stays usable, but warn: the media won't survive a reload.
        toast.warning("Uploads are not configured; this file is not persisted.");
        result = {
          id: "",
          name: file.name,
          size: file.size,
          type: file.type,
          url: URL.createObjectURL(file),
          delivery: "file",
        };
        setProgress(100);
      }

      setUploadedFile(result);
      onUploadComplete?.(result);

      return result;
    } catch (cause) {
      const reason = getErrorMessage(cause);
      const code = uploadNotReady(cause);
      setError(reason);
      setNotReady(code);
      if (code) toast.info(reason);
      else toast.error(reason);
      onUploadError?.(cause);
      return undefined;
    } finally {
      setProgress(0);
      setIsUploading(false);
      setUploadingFile(undefined);
    }
  }

  return {
    error,
    isUploading,
    notReady,
    processingPercent,
    progress,
    stage,
    uploadedFile,
    uploadFile,
    uploadingFile,
  };
}

export function getErrorMessage(err: unknown) {
  if (err instanceof Error && err.message.length > 0) return err.message;

  return "Something went wrong, please try again later.";
}
