export interface LinkedFileNode {
  url?: string;
  delivery?: "file" | "hls";
}

export function fileLink({ url, delivery }: LinkedFileNode): string | null {
  return delivery === "hls" ? null : (url ?? null);
}
