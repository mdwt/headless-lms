import { unstable_rethrow } from "next/navigation";
import type {
  EditorMediaKind,
  UploadedEditorFile,
  UploadNotReadyError,
} from "@headless-lms/editor";

import { editorLink, isLinkable } from "@/app/(dashboard)/media/asset-state";
import { isNotReady } from "@/app/(dashboard)/media/upload-flow";
import { waitUntilTaken, type SendFile } from "@/app/(dashboard)/media/upload-to-storage";
import { isRefusal, UNREACHABLE, type Refusal } from "@/lib/api/refusal";
import type { Asset } from "@/lib/api/types";
import { joinSignals } from "@/lib/join-signals";

interface EditorUploadOptions {
  send: SendFile;
  kind: EditorMediaKind;
  onProgress?: (fraction: number) => void;
  onStage?: (stage: "uploading" | "processing", percent?: number | null) => void;
  signal?: AbortSignal;
  leaveSignal?: AbortSignal;
}

async function sendAndWait(
  courseId: string,
  file: File,
  { send, kind, onProgress, signal, leaveSignal }: EditorUploadOptions,
): Promise<Asset | Refusal> {
  const sent = await send(file, {
    contentId: courseId,
    asFile: kind === "file",
    onProgress,
    signal,
  });
  if (isRefusal(sent)) return sent;
  const joined = joinSignals([signal, leaveSignal]);
  return waitUntilTaken(sent, { signal: joined.signal });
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
    opts.signal?.throwIfAborted();
    if (opts.leaveSignal?.aborted) return new Promise<never>(() => {});
    throw new Error(UNREACHABLE);
  });
  if (isRefusal(asset)) throw rejectionOf(asset);
  if (!isLinkable(asset)) {
    throw new Error(`${file.name} is in the library, but it can't be opened right now`);
  }

  return {
    id: asset.id,
    name: file.name,
    size: file.size,
    type: file.type,
    ...editorLink(asset),
  };
}
