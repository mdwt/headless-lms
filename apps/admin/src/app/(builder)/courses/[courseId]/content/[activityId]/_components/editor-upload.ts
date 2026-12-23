/**
 * Editor media uploads, wired to the same flow the media library uses: register
 * the asset, send its bytes, confirm, and for a hosted video wait until its host
 * has encoded it. The editor gets the file only once it can be shown.
 *
 * The returned URL is the staff library URL the asset carries, for display in
 * the editing session. The durable reference is the returned asset `id`, which
 * the editor persists on the media node; later reads of the activity serve its
 * URL in `files`.
 */

import { unstable_rethrow } from "next/navigation";
import type { EditorMediaKind, UploadedEditorFile } from "@headless-lms/editor";

import { uploadToLibrary, waitUntilReady } from "@/app/(dashboard)/media/upload-to-storage";
import { isRefusal, UNREACHABLE, type Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";

interface EditorUploadOptions {
  kind: EditorMediaKind;
  onProgress?: (fraction: number) => void;
  onStage?: (stage: "uploading" | "processing", percent?: number | null) => void;
  signal?: AbortSignal;
}

async function sendAndWait(
  courseId: string,
  file: File,
  { kind, onProgress, onStage, signal }: EditorUploadOptions,
): Promise<Asset | Refusal> {
  const sent = await uploadToLibrary(file, {
    contentId: courseId,
    asFile: kind === "file",
    onProgress,
  });
  return isRefusal(sent) ? sent : waitUntilReady(sent, { onStage, signal });
}

export async function uploadEditorFile(
  courseId: string,
  file: File,
  opts: EditorUploadOptions,
): Promise<UploadedEditorFile> {
  opts.onStage?.("uploading");
  const asset = await sendAndWait(courseId, file, opts).catch((err: unknown) => {
    unstable_rethrow(err);
    if (opts.signal?.aborted) return new Promise<never>(() => {});
    throw new Error(UNREACHABLE);
  });
  if (isRefusal(asset)) throw new Error(asset.refused);
  if (!asset.url || !asset.delivery) {
    throw new Error(`${file.name} is in the library, but it can't be opened right now`);
  }

  return {
    id: asset.id,
    name: file.name,
    size: file.size,
    type: file.type,
    url: asset.url,
    delivery: asset.delivery,
    downloadUrl: asset.downloadUrl,
  };
}
