export interface LinkedFileNode {
  name?: string;
  url?: string;
  delivery?: "file" | "hls";
}

export function fileLink({ url, delivery }: LinkedFileNode): string | null {
  return delivery === "hls" ? null : (url ?? null);
}

export function fileLabel({ name, url }: LinkedFileNode): string {
  if (name?.trim()) return name;
  if (!url || !URL.canParse(url)) return url ?? "";

  const { hostname, pathname } = new URL(url);
  const segment = pathname.split("/").filter(Boolean).at(-1);
  return segment ? decoded(segment) : hostname;
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
