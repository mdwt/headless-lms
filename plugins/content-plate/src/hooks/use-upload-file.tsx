"use client";

// Host-provided uploads. The app embedding the editor supplies an
// `UploadHandler` wired to its own media API (for the LMS admin:
// POST /api/assets → presigned PUT to storage → POST /api/assets/:id/confirm).
// Media components consume it through `useUploadFile`. Without a handler the file is
// kept as a local object URL so the editor still works in demos — but nothing
// is persisted.

import { createContext, useContext, useState, type ReactNode } from "react";

import type { EditorMediaKind } from "@headless-lms/editor";

import { IDLE_UPLOAD, runUpload, type UploadCallbacks, type UploadRun } from "../lib/run-upload";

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

export function useUploadFile(callbacks: UploadCallbacks = {}) {
  const handler = useContext(UploadContext);
  const [upload, setUpload] = useState<UploadRun>(IDLE_UPLOAD);

  function uploadFile(file: File, kind: EditorMediaKind) {
    const patch = (change: Partial<UploadRun>) =>
      setUpload((current) => ({ ...current, ...change }));
    return runUpload(file, kind, handler, patch, callbacks);
  }

  return { ...upload, uploadFile };
}
