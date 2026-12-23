"use server";

// Server actions for media (asset) mutations.

import { revalidatePath } from "next/cache";
import { Assets } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import { assetsQuery } from "@/lib/api/shared";
import type { Asset, AssetUse, ListParams, Paginated, UploadTicket } from "@/lib/api/types";

/**
 * Client-callable asset list. The media *page* reads through `serverApi` during
 * SSR; this exists for client surfaces that filter and page on their own —
 * currently the editor's library picker dialog.
 */
export async function listAssetsAction(
  params: ListParams,
  options: { contentId?: string; downloadable?: true; delivery?: "file" | "hls" } = {},
): Promise<Paginated<Asset> | Refusal> {
  const { contentId, downloadable, delivery } = options;
  return refusableValue(async () =>
    Assets.listAssets(
      { ...assetsQuery(params), contentId, downloadable, delivery },
      await authHeaders(),
    ),
  );
}

export async function getAssetAction(
  id: string,
  knownStatus?: Asset["status"],
): Promise<Asset | Refusal> {
  return refusableValue(async () => {
    const asset = await Assets.getAsset({ assetId: id }, await authHeaders());
    if (knownStatus && asset.status !== knownStatus) revalidatePath("/media");
    return asset;
  });
}

export async function listAssetUsesAction(id: string): Promise<AssetUse[] | Refusal> {
  return refusableValue(async () => Assets.listAssetUses({ assetId: id }, await authHeaders()));
}

export async function deleteAssetAction(id: string, inBackground = false): Promise<Refusal | null> {
  return refusable(async () => {
    await Assets.deleteAsset({ assetId: id }, await authHeaders());
    if (!inBackground) revalidatePath("/media");
  });
}

export interface UploadMeta {
  filename: string;
  contentType: string;
  size: number;
  contentId?: string;
  asFile?: boolean;
}

/**
 * Step 1 of upload: register the asset and get the ticket that says how to send
 * its bytes. The client sends them straight to object storage or the video
 * host, then calls `confirmAssetAction`.
 */
export async function requestUploadAction(meta: UploadMeta): Promise<UploadTicket | Refusal> {
  return refusableValue(async () => Assets.requestUpload(meta, await authHeaders()));
}

/** Step 3 of upload: confirm so the API captures the final size/content-type. */
export async function confirmAssetAction(
  id: string,
  inBackground = false,
): Promise<Asset | Refusal> {
  return refusableValue(async () => {
    const asset = await Assets.confirmAsset({ assetId: id }, await authHeaders());
    if (!inBackground && asset.status !== "pending") revalidatePath("/media");
    return asset;
  });
}
