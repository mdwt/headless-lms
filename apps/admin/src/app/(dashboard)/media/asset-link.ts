import type { MouseEvent } from "react";
import { unstable_rethrow } from "next/navigation";

import type { Asset } from "@/lib/api/types";

import { isRefusal, UNREACHABLE, type Refusal } from "@/lib/api/refusal";

const CANNOT_BE_OPENED = "This file can't be opened right now.";

async function readAsset(
  id: string,
  read: (id: string) => Promise<Asset | Refusal>,
): Promise<Asset> {
  const asset = await read(id).catch((err: unknown): Refusal => {
    unstable_rethrow(err);
    return { refused: UNREACHABLE };
  });
  if (isRefusal(asset)) throw new Error(asset.refused);
  return asset;
}

export async function freshAsset(
  id: string,
  read: (id: string) => Promise<Asset | Refusal>,
): Promise<Asset & { url: string }> {
  const asset = await readAsset(id, read);
  const { url } = asset;
  if (!url) throw new Error(CANNOT_BE_OPENED);
  return { ...asset, url };
}

export async function freshLink(
  id: string,
  field: "url" | "downloadUrl",
  read: (id: string) => Promise<Asset | Refusal>,
): Promise<string> {
  const link = (await readAsset(id, read))[field];
  if (!link) throw new Error(CANNOT_BE_OPENED);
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

const DOWNLOAD_STARTED_AFTER = 60_000;

export function startDownload(url: string): void {
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.src = url;
  document.body.append(frame);
  setTimeout(() => frame.remove(), DOWNLOAD_STARTED_AFTER);
}

export function downloadInPlace(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  startDownload(event.currentTarget.href);
}
