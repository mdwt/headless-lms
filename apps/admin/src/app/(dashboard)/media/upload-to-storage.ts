/**
 * Client-side upload module. Sending the bytes is irreducibly browser-only: it
 * talks to object storage or the video host directly (not through the API) and
 * needs XHR to surface real progress. It runs between the Server Actions in
 * `actions.ts` (`requestUploadAction` → send → `confirmAssetAction`); the flow
 * itself lives in `upload-flow.ts`, tested there.
 */

import type { UploadError, UploadErrorCode, UploadOptions } from "@headless-lms/video-upload";
import { upload } from "@headless-lms/adapter-video-cloudflare/client";

import type { Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";
import { joinSignals } from "@/lib/join-signals";

import {
  confirmAssetAction,
  deleteAssetAction,
  getAssetAction,
  requestUploadAction,
} from "./actions";
import { attachUpload, type Attachment } from "./attach-upload";
import type { LibrarySession } from "./library-session";
import { sendToLibrary, waitForVideo, type UploadFlowDeps } from "./upload-flow";

/**
 * PUT the file straight to object storage using the presigned URL + headers
 * from the upload ticket. Uses XHR so the caller can show real upload progress.
 */
export function putToStorage(
  url: string,
  headers: Record<string, string>,
  file: File,
  { onProgress, signal }: UploadOptions = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const stop = () => {
      xhr.abort();
      reject(signal?.reason);
    };
    const fail = (code: UploadErrorCode, message: string, status?: number) =>
      reject(Object.assign(new Error(message), { code, status }) satisfies UploadError);
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      const { status } = xhr;
      if (status >= 200 && status < 300) resolve();
      else if (status >= 400) fail("upload_refused", "Storage refused the upload", status);
      else fail("upload_interrupted", `Storage answered the upload with ${status}`);
    };
    xhr.onerror = () =>
      fail("upload_interrupted", "Couldn't reach storage (check the bucket's CORS configuration)");
    xhr.onloadend = () => signal?.removeEventListener("abort", stop);
    signal?.addEventListener("abort", stop, { once: true });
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

const inBackground: UploadFlowDeps = {
  ...deps,
  confirm: (id) => confirmAssetAction(id, true),
  read: (id) => getAssetAction(id),
  remove: (id) => deleteAssetAction(id, true),
};

export const backgroundCalls = {
  send: (file: File, options: Parameters<typeof sendToLibrary>[1]) =>
    sendToLibrary(file, options, inBackground),
  wait: (asset: Asset, options: Parameters<typeof waitForVideo>[1]) =>
    waitForVideo(asset, options, inBackground),
  read: (id: string) => getAssetAction(id),
};

export type SendFile = ReturnType<typeof followedUploads>["uploadToLibrary"];

export function followedUploads({
  follow,
  offer,
  withdraw,
}: Pick<LibrarySession, "follow" | "offer" | "withdraw">) {
  const uploadToLibrary = (
    file: File,
    options: Parameters<typeof sendToLibrary>[1] = {},
  ): Promise<Asset | Refusal> =>
    follow(async ({ signal, onSent }) => {
      const joined = joinSignals([options.signal, signal]);
      try {
        return await sendToLibrary(
          file,
          {
            ...options,
            signal: joined.signal,
            onSent: () => {
              onSent();
              options.onSent?.();
            },
          },
          deps,
        );
      } finally {
        joined.release();
      }
    });
  return {
    uploadToLibrary,
    uploadAndAttach: (file: File, attachment: Attachment): Promise<void> =>
      attachUpload(file, attachment, {
        send: uploadToLibrary,
        confirm: deps.confirm,
        remove: deps.remove,
        offer,
        withdraw,
      }),
  };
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
