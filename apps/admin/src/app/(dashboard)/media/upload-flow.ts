import type { VideoUpload } from "@headless-lms/video-upload-cloudflare";

import type { Asset, UploadTicket } from "@/lib/api/types";

import { isRefusal, type Refusal } from "../../../lib/api/refusal";

export interface UploadFlowDeps {
  request(meta: {
    filename: string;
    contentType: string;
    size: number;
    contentId?: string;
    asFile?: boolean;
  }): Promise<UploadTicket | Refusal>;
  put(
    url: string,
    headers: Record<string, string>,
    file: File,
    onProgress?: (fraction: number) => void,
  ): Promise<void>;
  upload: VideoUpload;
  confirm(id: string): Promise<Asset | Refusal>;
  read(id: string, knownStatus: Asset["status"]): Promise<Asset | Refusal>;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

const VIDEO_TYPE_BY_EXTENSION = new Map([
  ["mp4", "video/mp4"],
  ["m4v", "video/x-m4v"],
  ["mov", "video/quicktime"],
  ["mkv", "video/x-matroska"],
  ["webm", "video/webm"],
  ["ogv", "video/ogg"],
]);

export function contentTypeOf(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  const extension = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? "";
  return VIDEO_TYPE_BY_EXTENSION.get(extension) ?? "application/octet-stream";
}

const READ_DELAYS = [5_000, 10_000];
const LATER_READ_DELAY = 15_000;

export function readDelay(readsSoFar: number): number {
  return READ_DELAYS[readsSoFar] ?? LATER_READ_DELAY;
}

export async function sendToLibrary(
  file: File,
  options: {
    contentId?: string;
    asFile?: boolean;
    onProgress?: (fraction: number) => void;
    signal?: AbortSignal;
  },
  deps: UploadFlowDeps,
): Promise<Asset | Refusal> {
  const { contentId, asFile, onProgress, signal } = options;
  const ticket = await deps.request({
    filename: file.name,
    contentType: contentTypeOf(file),
    size: file.size,
    ...(contentId && { contentId }),
    ...(asFile && { asFile }),
  });
  if (isRefusal(ticket)) return ticket;
  try {
    if (ticket.protocol === "put") {
      await deps.put(ticket.uploadUrl, ticket.headers, file, onProgress);
    } else {
      await deps.upload(file, ticket, { onProgress, signal });
    }
  } catch (err) {
    if (err instanceof Error && !signal?.aborted) return { refused: err.message };
    throw err;
  }
  return deps.confirm(ticket.asset.id);
}

const LOST_READS_ALLOWED = 2;

export async function waitForVideo(
  asset: Asset,
  options: {
    onStage?: (stage: "processing", percent: number | null) => void;
    signal?: AbortSignal;
  },
  deps: UploadFlowDeps,
): Promise<Asset | Refusal> {
  const { onStage, signal } = options;
  let current = asset;
  let reported: number | null | undefined;
  let lostReads = 0;

  for (let reads = 0; ; reads++) {
    if (current.status === "ready") return current;
    if (current.status === "failed") {
      return { refused: current.failureReason ?? "The video could not be processed." };
    }
    if (current.status === "pending" && current.host === "storage") {
      return { refused: "The file did not arrive. Upload it again." };
    }
    if (reported === undefined || (current.processingPercent ?? reported) !== reported) {
      reported = current.processingPercent;
      onStage?.("processing", reported);
    }

    signal?.throwIfAborted();
    await deps.sleep(readDelay(reads), signal);
    signal?.throwIfAborted();

    try {
      const next = await deps.read(current.id, current.status);
      if (isRefusal(next)) return next;
      current = next;
      lostReads = 0;
    } catch (err) {
      lostReads++;
      if (lostReads > LOST_READS_ALLOWED) throw err;
    }
  }
}
