import type { AssetLink } from "@headless-lms/editor";

import type { Asset } from "@/lib/api/types";

import { NOT_READY_TEXT } from "./upload-flow";

export function pendingLabel(wasSent: boolean): string {
  return wasSent ? "Sent, not confirmed yet" : "Waiting for upload";
}

export function pendingText(wasSent: boolean): string {
  return wasSent ? NOT_READY_TEXT.upload_unconfirmed : "This file is not confirmed yet.";
}

export function statusText(
  asset: Pick<Asset, "status" | "processingPercent" | "failureReason">,
  wasSent = false,
): string | null {
  switch (asset.status) {
    case "pending":
      return pendingLabel(wasSent);
    case "processing":
      return asset.processingPercent === null
        ? "Processing…"
        : `Processing… ${asset.processingPercent}%`;
    case "failed":
      return asset.failureReason ? `Failed: ${asset.failureReason}` : "Failed";
    case "ready":
      return null;
  }
}

export function isSelectable(asset: Pick<Asset, "status" | "url">): boolean {
  return asset.status === "ready" && asset.url !== null;
}

export function isPickable(asset: Pick<Asset, "status" | "url">, takesProcessing = false): boolean {
  return isSelectable(asset) || (takesProcessing && asset.status === "processing");
}

export function isLinkable(asset: Pick<Asset, "status" | "url">): boolean {
  return isPickable(asset, true);
}

export function editorLink({
  status,
  url,
  delivery,
  processingPercent,
  failureReason,
}: Pick<Asset, "status" | "url" | "delivery" | "processingPercent" | "failureReason">): AssetLink {
  return {
    status: status === "pending" ? "processing" : status,
    url,
    delivery,
    percent: processingPercent,
    reason: failureReason,
  };
}

export function isVideo(asset: Pick<Asset, "kind">): boolean {
  return asset.kind === "video";
}

export function downloadNote(
  asset: Pick<Asset, "kind" | "status" | "delivery" | "downloadUrl">,
): string | null {
  const isStreamed = isVideo(asset) && asset.status === "ready" && asset.delivery === "hls";
  return isStreamed && !asset.downloadUrl ? "A streamed video has no file to download." : null;
}

export function showsFrame(asset: Pick<Asset, "kind" | "status" | "url" | "delivery">): boolean {
  return isVideo(asset) && isSelectable(asset) && asset.delivery === "file";
}

export function keepReadyRows(shown: Asset[], fresh: Asset[]): Asset[] {
  const shownById = new Map(shown.map((asset) => [asset.id, asset]));
  return fresh.map((asset) => {
    const before = shownById.get(asset.id);
    return before &&
      isSelectable(before) &&
      asset.status === "ready" &&
      before.updatedAt === asset.updatedAt
      ? before
      : asset;
  });
}

export function durationText(seconds: number | null): string | null {
  if (seconds === null) return null;
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
