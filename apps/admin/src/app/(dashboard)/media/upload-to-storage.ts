/**
 * Client-side upload module. Sending the bytes is irreducibly browser-only: it
 * talks to object storage or the video host directly (not through the API) and
 * needs XHR to surface real progress. It runs between the Server Actions in
 * `actions.ts` (`requestUploadAction` → send → `confirmAssetAction`); the flow
 * itself lives in `upload-flow.ts`, tested there.
 */

import { upload } from "@headless-lms/video-upload-cloudflare";

import { ApiError } from "@/lib/api/http";
import type { Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

import {
  confirmAssetAction,
  deleteAssetAction,
  getAssetAction,
  requestUploadAction,
} from "./actions";
import { sendToLibrary, waitForVideo, type UploadFlowDeps } from "./upload-flow";

/**
 * PUT the file straight to object storage using the presigned URL + headers
 * from the upload ticket. Uses XHR so the caller can show real upload progress.
 */
export function putToStorage(
  url: string,
  headers: Record<string, string>,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new ApiError(xhr.status, "Upload to storage failed"));
    };
    xhr.onerror = () =>
      reject(new ApiError(0, "Couldn't reach storage (check the bucket's CORS configuration)"));
    xhr.send(file);
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const wake = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", wake);
      resolve();
    };
    const timer = window.setTimeout(wake, ms);
    signal?.addEventListener("abort", wake, { once: true });
  });
}

const deps: UploadFlowDeps = {
  request: requestUploadAction,
  put: putToStorage,
  upload,
  confirm: confirmAssetAction,
  read: getAssetAction,
  remove: deleteAssetAction,
  sleep,
};

export function uploadToLibrary(
  file: File,
  options: {
    contentId?: string;
    asFile?: boolean;
    onProgress?: (fraction: number) => void;
    onSent?: () => void;
  } = {},
): Promise<Asset | Refusal> {
  return sendToLibrary(file, options, deps);
}

export function waitUntilReady(
  asset: Asset,
  options: {
    onStage?: (stage: "processing", percent: number | null) => void;
    signal?: AbortSignal;
  } = {},
): Promise<Asset | Refusal> {
  return waitForVideo(asset, options, deps);
}
