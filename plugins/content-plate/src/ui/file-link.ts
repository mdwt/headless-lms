export interface LinkedFileNode {
  assetId?: string;
  url?: string;
  delivery?: "file" | "hls";
  downloadUrl?: string | null;
}

export function fileLink({ assetId, url, delivery, downloadUrl }: LinkedFileNode): string | null {
  if (downloadUrl) return downloadUrl;
  return assetId || delivery === "hls" ? null : (url ?? null);
}
