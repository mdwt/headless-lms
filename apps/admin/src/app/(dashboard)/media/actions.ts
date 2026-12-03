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
  contentId?: string,
): Promise<Paginated<Asset> | Refusal> {
  return refusableValue(async () =>
    Assets.listAssets({ ...assetsQuery(params), contentId }, await authHeaders()),
  );
}

export async function listAssetUsesAction(id: string): Promise<AssetUse[] | Refusal> {
  return refusableValue(async () => Assets.listAssetUses({ assetId: id }, await authHeaders()));
}

export async function deleteAssetAction(id: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Assets.deleteAsset({ assetId: id }, await authHeaders());
    revalidatePath("/media");
  });
}

export interface UploadMeta {
  filename: string;
  contentType: string;
  contentId?: string;
}

/**
 * Step 1 of upload: register the asset and mint a presigned PUT ticket. The
 * client PUTs the bytes straight to object storage (XHR, with progress), then
 * calls `confirmAssetAction`.
 */
export async function requestUploadAction(meta: UploadMeta): Promise<UploadTicket | Refusal> {
  return refusableValue(async () => Assets.requestUpload(meta, await authHeaders()));
}

/** Step 3 of upload: confirm so the API captures the final size/content-type. */
export async function confirmAssetAction(id: string): Promise<Asset | Refusal> {
  return refusableValue(async () => {
    const asset = await Assets.confirmAsset({ assetId: id }, await authHeaders());
    revalidatePath("/media");
    return asset;
  });
}
