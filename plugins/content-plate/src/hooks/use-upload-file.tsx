"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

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
    signal: AbortSignal;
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
  const running = useRef<AbortController | null>(null);

  function uploadFile(file: File, kind: EditorMediaKind) {
    const patch = (change: Partial<UploadRun>) =>
      setUpload((current) => ({ ...current, ...change }));
    running.current = new AbortController();
    return runUpload(file, kind, handler, patch, callbacks, running.current.signal);
  }

  const stopUpload = useCallback(() => running.current?.abort(), []);

  return { ...upload, uploadFile, stopUpload };
}
