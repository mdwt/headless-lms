"use server";

// Server actions for bundle mutations.

import { revalidatePath } from "next/cache";
import { Content } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import { getPermissions } from "@/lib/auth/server-permissions";
import { CONTENT_READS } from "@/lib/permissions";
import type { Bundle } from "@/lib/api/types";

export async function searchBundleContentAction(
  search: string,
): Promise<
  { id: string; title: string; type: "course" | "download" | "community" | "event" }[] | Refusal
> {
  return refusableValue(async () => {
    const permissions = await getPermissions();
    if (!permissions.anywhereAny(CONTENT_READS)) return [];
    const page = await Content.listContent(
      { page: 1, pageSize: 20, sort: "title", search: search || undefined },
      await authHeaders(),
    );
    return page.rows.map(({ id, title, type }) => ({ id, title, type }));
  });
}

function revalidateBundles(): void {
  revalidatePath("/bundles");
}

export async function createBundleAction(input: {
  name: string;
  contentIds?: string[];
}): Promise<Bundle | Refusal> {
  return refusableValue(async () => {
    const bundle = await Content.createBundle(
      { name: input.name, contentIds: input.contentIds },
      await authHeaders(),
    );
    revalidateBundles();
    return bundle;
  });
}

/** Rename + item diff in one submit — the dialog sends what changed. */
export async function updateBundleAction(
  bundleId: string,
  patch: { name?: string; addContentIds?: string[]; removeContentIds?: string[] },
): Promise<Refusal | null> {
  return refusable(async () => {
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
  });
}

export async function deleteBundleAction(bundleId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Content.deleteBundle({ bundleId }, await authHeaders());
    revalidateBundles();
  });
}
