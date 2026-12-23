import type { Asset } from "@/lib/api/types";

export function pendingLabel(wasSent: boolean): string {
  return wasSent ? "Sent, not confirmed yet" : "Waiting for upload";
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

export function isVideo(asset: Pick<Asset, "kind">): boolean {
  return asset.kind === "video";
}

export function showsFrame(asset: Pick<Asset, "kind" | "status" | "url" | "delivery">): boolean {
  return isVideo(asset) && isSelectable(asset) && asset.delivery === "file";
}

export function anyAwaited(
  assets: Pick<Asset, "id" | "status">[],
  sent: ReadonlySet<string>,
): boolean {
  return assets.some(
    ({ id, status }) => status === "processing" || (status === "pending" && sent.has(id)),
  );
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
