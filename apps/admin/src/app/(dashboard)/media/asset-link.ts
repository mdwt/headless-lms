import { unstable_rethrow } from "next/navigation";

import type { Asset } from "@/lib/api/types";

import { isRefusal, UNREACHABLE, type Refusal } from "../../../lib/api/refusal";

export async function freshLink(
  id: string,
  field: "url" | "downloadUrl",
  read: (id: string) => Promise<Asset | Refusal>,
): Promise<string> {
  const asset = await read(id).catch((err: unknown): Refusal => {
    unstable_rethrow(err);
    return { refused: UNREACHABLE };
  });
  if (isRefusal(asset)) throw new Error(asset.refused);
  const link = asset[field];
  if (!link) throw new Error("This file can't be opened right now.");
  return link;
}

export async function copyLink(link: Promise<string>): Promise<void> {
  if (typeof ClipboardItem === "undefined") {
    await navigator.clipboard.writeText(await link);
    return;
  }
  const text = link.then((url) => new Blob([url], { type: "text/plain" }));
  await Promise.all([link, navigator.clipboard.write([new ClipboardItem({ "text/plain": text })])]);
}

export function openDownload(url: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.target = "_blank";
  anchor.rel = "noreferrer";
  anchor.click();
}
