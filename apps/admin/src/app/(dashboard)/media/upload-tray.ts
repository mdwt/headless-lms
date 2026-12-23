import type { Asset } from "@/lib/api/types";

import { NOT_READY_TEXT } from "./upload-flow";

export interface UploadItem {
  id: string;
  assetId: string | null;
  name: string;
  progress: number;
  percent: number | null;
  reason: string | null;
  status: "uploading" | "processing" | "later" | "done" | "error";
}

export function followRow(upload: UploadItem, rows: Asset[]): UploadItem {
  if (upload.status !== "later") return upload;
  const row = rows.find((asset) => asset.id === upload.assetId);
  switch (row?.status) {
    case "ready":
      return { ...upload, status: "done", reason: null };
    case "failed":
      return {
        ...upload,
        status: "error",
        reason: row.failureReason ?? "The video could not be processed.",
      };
    case "processing":
      return upload.reason === NOT_READY_TEXT.upload_processing
        ? upload
        : { ...upload, reason: NOT_READY_TEXT.upload_processing };
    default:
      return upload;
  }
}
