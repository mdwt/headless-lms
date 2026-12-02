/**
 * Editor media uploads, wired to the existing assets API — the same
 * three-step flow the media library uses: POST /api/assets (mint asset +
 * presigned PUT ticket) → PUT the bytes to storage (XHR, real progress) →
 * POST /api/assets/:id/confirm.
 *
 * The returned URL is the staff library URL the confirm response carries, for
 * display in the editing session. The durable reference is the returned asset
 * `id`, which the editor persists on the media node; later reads of the
 * activity serve its URL in `files`.
 */

import { unstable_rethrow } from "next/navigation";
import type { UploadedEditorFile } from "@headless-lms/editor";

import { uploadToLibrary } from "@/app/(dashboard)/media/upload-to-storage";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";

export async function uploadEditorFile(
  courseId: string,
  file: File,
  opts: { onProgress?: (fraction: number) => void } = {},
): Promise<UploadedEditorFile> {
  const asset = await uploadToLibrary(file, {
    contentId: courseId,
    onProgress: opts.onProgress,
  }).catch((err: unknown) => {
    unstable_rethrow(err);
    throw new Error(UNREACHABLE);
  });
  if (isRefusal(asset)) throw new Error(asset.refused);
  if (!asset.url) {
    throw new Error(`${file.name} has not finished uploading`);
  }

  return {
    id: asset.id,
    name: file.name,
    size: file.size,
    type: file.type,
    url: asset.url,
  };
}
