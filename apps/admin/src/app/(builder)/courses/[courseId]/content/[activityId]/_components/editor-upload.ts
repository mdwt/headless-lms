import { unstable_rethrow } from "next/navigation";
import type {
  EditorMediaKind,
  UploadedEditorFile,
  UploadNotReadyError,
} from "@headless-lms/editor";

import type { Asset } from "@/lib/api/types";

import { isNotReady } from "../../../../../../(dashboard)/media/upload-flow";
import {
  uploadToLibrary,
  waitUntilReady,
} from "../../../../../../(dashboard)/media/upload-to-storage";
import { isRefusal, UNREACHABLE, type Refusal } from "../../../../../../../lib/api/refusal";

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

function rejectionOf(refusal: Refusal): Error {
  const error = new Error(refusal.refused);
  if (!isNotReady(refusal)) return error;
  return Object.assign(error, { code: refusal.code }) satisfies UploadNotReadyError;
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
  if (isRefusal(asset)) throw rejectionOf(asset);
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
  };
}
