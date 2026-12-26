import { unstable_rethrow } from "next/navigation";
import type { UploadNotReadyCode } from "@headless-lms/editor";
import type { UploadError, UploadOptions, VideoUpload } from "@headless-lms/video-upload";

import type { Asset, UploadTicket } from "@/lib/api/types";

import { isRefusal, type Refusal } from "@/lib/api/refusal";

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
    options: UploadOptions,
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

export const PENDING_FOLLOWED_FOR = 15 * 60_000;

const LOST_ANSWERS_ALLOWED = 2;

export async function answerOf<T>(ask: () => Promise<T | Refusal>): Promise<T | Refusal | null> {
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

function notReady({ id, status }: Pick<Asset, "id" | "status">): NotReady {
  const code = status === "processing" ? "upload_processing" : "upload_unconfirmed";
  return { refused: NOT_READY_TEXT[code], code, assetId: id };
}

export function sendFailureText(err: unknown): string {
  const { code, status } = (err ?? {}) as Partial<UploadError>;
  switch (code) {
    case "upload_unsupported":
      return "This admin app is built for another video provider than the server uses, so uploading the file again will not help. Tell the person who runs the site.";
    case "upload_interrupted":
      return "The upload was interrupted while the file was being sent. Upload it again.";
    case "upload_refused":
      return status === 413
        ? "The file is too large to upload. Upload a smaller one."
        : "The upload was refused, which can happen when it takes too long. Upload the file again.";
    default:
      return "The file could not be sent. Upload it again.";
  }
}

async function removeUnsent(id: string, remove: UploadFlowDeps["remove"]): Promise<void> {
  await remove(id).catch(() => null);
}

export async function refuseMissing(
  asset: Asset,
  remove: UploadFlowDeps["remove"],
): Promise<Asset | Refusal> {
  if (asset.status !== "pending" || asset.host !== "storage") return asset;
  await removeUnsent(asset.id, remove);
  return { refused: "The file did not arrive. Upload it again." };
}

async function confirmStored(asset: Asset, deps: UploadFlowDeps): Promise<Asset | Refusal> {
  for (let lost = 0; ; lost++) {
    const answer = await answerOf(() => deps.confirm(asset.id));
    if (answer) return isRefusal(answer) ? answer : refuseMissing(answer, deps.remove);
    if (lost === LOST_ANSWERS_ALLOWED) return notReady(asset);
    await deps.sleep(readDelay(lost));
  }
}

function logUploadFailure(err: unknown) {
  const { code, status, message } = (err ?? {}) as Partial<UploadError>;
  console.error("upload failed:", { code, status, message });
}

export async function sendToLibrary(
  file: File,
  options: {
    contentId?: string;
    asFile?: boolean;
    onTicket?: (ticket: UploadTicket) => void;
    onProgress?: (fraction: number) => void;
    onSent?: () => void;
    signal?: AbortSignal;
  },
  deps: UploadFlowDeps,
): Promise<Asset | Refusal> {
  const { contentId, asFile, onTicket, onProgress, onSent, signal } = options;
  signal?.throwIfAborted();
  const ticket = await deps.request({
    filename: file.name,
    contentType: contentTypeOf(file),
    size: file.size,
    ...(contentId && { contentId }),
    ...(asFile && { asFile }),
  });
  if (isRefusal(ticket)) return ticket;
  onTicket?.(ticket);
  try {
    signal?.throwIfAborted();
    if (ticket.protocol === "put") {
      await deps.put(ticket.uploadUrl, ticket.headers, file, { onProgress, signal });
    } else {
      await deps.upload(file, ticket, { onProgress, signal });
    }
  } catch (err) {
    await removeUnsent(ticket.asset.id, deps.remove);
    signal?.throwIfAborted();
    logUploadFailure(err);
    return { refused: sendFailureText(err) };
  }
  onSent?.();
  return ticket.asset.host === "storage" ? confirmStored(ticket.asset, deps) : ticket.asset;
}

export const ENDED_BY = new Map([
  [403, "You no longer have access to this file."],
  [404, "This file is no longer in the library."],
]);

export async function waitForVideo(
  asset: Asset,
  options: {
    until?: "processing" | "ready";
    onStage?: (stage: "processing", percent: number | null) => void;
    signal?: AbortSignal;
  },
  deps: UploadFlowDeps,
): Promise<Asset | Refusal> {
  const { until = "ready", onStage, signal } = options;
  let current = asset;
  let reported: number | null | undefined;
  let lost = 0;
  let waits = 0;
  let waited = 0;

  for (let askNow = asset.status === "pending"; ; askNow = false) {
    if (current.status === "ready" || current.status === until) return current;
    if (current.status === "failed") {
      return { refused: current.failureReason ?? "The video could not be processed." };
    }

    if (current.status === "pending" && waited >= PENDING_FOLLOWED_FOR) return notReady(current);

    if (!askNow) {
      const isNews = reported === undefined || (current.processingPercent ?? reported) !== reported;
      if (current.status === "processing" && isNews) {
        reported = current.processingPercent;
        onStage?.("processing", reported);
      }
      signal?.throwIfAborted();
      const delay = readDelay(waits++);
      await deps.sleep(delay, signal);
      waited += delay;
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
