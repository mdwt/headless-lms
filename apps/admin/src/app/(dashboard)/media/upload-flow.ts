import { unstable_rethrow } from "next/navigation";
import type { UploadNotReadyCode } from "@headless-lms/editor";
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
  remove(id: string): Promise<Refusal | null>;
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

const LOST_ANSWERS_ALLOWED = 2;

export async function answerOf(
  ask: () => Promise<Asset | Refusal>,
): Promise<Asset | Refusal | null> {
  try {
    const answer = await ask();
    const status = isRefusal(answer) ? (answer.status ?? 0) : 0;
    return status === 429 || status >= 500 ? null : answer;
  } catch (err) {
    unstable_rethrow(err);
    return null;
  }
}

export const NOT_READY_TEXT: Record<UploadNotReadyCode, string> = {
  upload_processing: "The video is in the library and still processing.",
  upload_unconfirmed: "The file was sent, but could not be confirmed yet.",
};

export interface NotReady extends Refusal {
  code: UploadNotReadyCode;
  assetId: string;
}

export function isNotReady(refusal: Refusal): refusal is NotReady {
  return refusal.code !== undefined && Object.hasOwn(NOT_READY_TEXT, refusal.code);
}

export function uploadFailureTitle(refusal: Refusal): string {
  return isNotReady(refusal) ? "File not confirmed yet" : "Upload failed";
}

function notReady({ id, status }: Pick<Asset, "id" | "status">): NotReady {
  const code = status === "processing" ? "upload_processing" : "upload_unconfirmed";
  return { refused: NOT_READY_TEXT[code], code, assetId: id };
}

export function sendFailureText(err: unknown): string {
  const { status, originalResponse, message } = (err ?? {}) as {
    status?: number;
    originalResponse?: unknown;
    message?: string;
  };
  if (status === 0 || originalResponse === null) {
    return "The connection was lost while the file was being sent. Upload it again.";
  }
  const refusedWith = status ?? Number(/refused the upload \((\d+)\)/.exec(message ?? "")?.[1]);
  if (refusedWith === 413) return "The file is too large to upload. Upload a smaller one.";
  if (refusedWith) {
    return "The upload was refused, which can happen when it takes too long. Upload the file again.";
  }
  return "The file could not be sent. Upload it again.";
}

async function confirmStored(asset: Asset, deps: UploadFlowDeps): Promise<Asset | Refusal> {
  for (let lost = 0; ; lost++) {
    const answer = await answerOf(() => deps.confirm(asset.id));
    if (answer) return answer;
    if (lost === LOST_ANSWERS_ALLOWED) return notReady(asset);
    await deps.sleep(readDelay(lost));
  }
}

export async function sendToLibrary(
  file: File,
  options: {
    contentId?: string;
    asFile?: boolean;
    onProgress?: (fraction: number) => void;
  },
  deps: UploadFlowDeps,
): Promise<Asset | Refusal> {
  const { contentId, asFile, onProgress } = options;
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
      await deps.upload(file, ticket, { onProgress });
    }
  } catch (err) {
    console.error("upload failed:", err);
    await deps.remove(ticket.asset.id).catch(() => null);
    return { refused: sendFailureText(err) };
  }
  return ticket.asset.host === "storage" ? confirmStored(ticket.asset, deps) : ticket.asset;
}

export const ENDED_BY = new Map([
  [403, "You no longer have access to this file."],
  [404, "This file is no longer in the library."],
]);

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
  let lost = 0;
  let waits = 0;

  for (let askNow = asset.status === "pending"; ; askNow = false) {
    if (current.status === "ready") return current;
    if (current.status === "failed") {
      return { refused: current.failureReason ?? "The video could not be processed." };
    }
    if (current.status === "pending" && current.host === "storage") {
      return { refused: "The file did not arrive. Upload it again." };
    }

    if (!askNow) {
      if (reported === undefined || (current.processingPercent ?? reported) !== reported) {
        reported = current.processingPercent;
        onStage?.("processing", reported);
      }
      signal?.throwIfAborted();
      await deps.sleep(readDelay(waits++), signal);
      signal?.throwIfAborted();
    }

    const { id, status } = current;
    const answer = await answerOf(() =>
      status === "pending" ? deps.confirm(id) : deps.read(id, status),
    );
    if (answer && !isRefusal(answer)) {
      current = answer;
      lost = 0;
      continue;
    }
    const ended = answer?.status && ENDED_BY.get(answer.status);
    if (ended) return { refused: ended };
    if (++lost > LOST_ANSWERS_ALLOWED) {
      return notReady(current);
    }
  }
}
