"use server";

// Server actions for bundle mutations.

import { revalidatePath } from "next/cache";
import { Content } from "@headless-lms/sdk";

import { authHeaders } from "@/lib/api/server-call";
import type { Bundle, BundleItem } from "@/lib/api/types";

const BUNDLE_ITEMS_PAGE = 100;

export async function bundleItemsAction(
  bundleId: string,
  page: number,
): Promise<{ rows: BundleItem[]; more: boolean }> {
  const found = await Content.listBundleItems(
    { bundleId, page, pageSize: BUNDLE_ITEMS_PAGE },
    await authHeaders(),
  );
  return { rows: found.rows, more: found.total > page * BUNDLE_ITEMS_PAGE };
}

export async function bundleItemTitlesAction(
  bundleId: string,
): Promise<{ titles: string[]; more: boolean }> {
  const page = await Content.listBundleItems(
    { bundleId, page: 1, pageSize: 20 },
    await authHeaders(),
  );
  return {
    titles: page.rows.flatMap((item) => (item.title ? [item.title] : [])),
    more: page.total > page.rows.length,
  };
}

function revalidateBundles(): void {
  revalidatePath("/bundles");
}

export async function createBundleAction(input: {
  name: string;
  contentIds?: string[];
}): Promise<Bundle> {
  const bundle = await Content.createBundle(
    { name: input.name, contentIds: input.contentIds },
    await authHeaders(),
  );
  revalidateBundles();
  return bundle;
}

/** Rename + item diff in one submit — the dialog sends what changed. */
export async function updateBundleAction(
  bundleId: string,
  patch: { name?: string; addContentIds?: string[]; removeContentIds?: string[] },
): Promise<void> {
  const headers = await authHeaders();
  if (patch.name !== undefined) {
    await Content.updateBundle({ bundleId, name: patch.name }, headers);
  }
  for (const contentId of patch.addContentIds ?? []) {
    await Content.addBundleItem({ bundleId, contentId }, headers);
  }
  for (const contentId of patch.removeContentIds ?? []) {
    await Content.removeBundleItem({ bundleId, contentId }, headers);
  }
  revalidateBundles();
}

export async function deleteBundleAction(bundleId: string): Promise<void> {
  await Content.deleteBundle({ bundleId }, await authHeaders());
  revalidateBundles();
}
