/**
 * Client-side upload helpers. The direct-to-storage PUT is irreducibly
 * browser-only — it needs XHR to surface real upload progress and it talks to
 * object storage directly (not through the API). It runs between the two
 * Server Actions in `actions.ts` (`requestUploadAction` → PUT → `confirmAssetAction`).
 *
 * Ported out of `lib/api/sdk.ts` so the media island no longer depends on the
 * react-query client at all.
 */

import { ApiError } from "@/lib/api/http";
import { isRefusal, type Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

import { confirmAssetAction, requestUploadAction } from "./actions";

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

export async function uploadToLibrary(
  file: File,
  options: { contentId?: string; onProgress?: (fraction: number) => void } = {},
): Promise<Asset | Refusal> {
  const ticket = await requestUploadAction({
    filename: file.name,
    contentType: file.type || "application/octet-stream",
    ...(options.contentId && { contentId: options.contentId }),
  });
  if (isRefusal(ticket)) return ticket;
  try {
    await putToStorage(ticket.uploadUrl, ticket.headers ?? {}, file, options.onProgress);
  } catch (err) {
    if (err instanceof ApiError) return { refused: err.message };
    throw err;
  }
  return confirmAssetAction(ticket.asset.id);
}
