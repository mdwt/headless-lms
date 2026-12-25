"use server";

import { revalidatePath } from "next/cache";
import { Notifications } from "@headless-lms/sdk";

import { refusable, refusalOf, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import { listRefusal, type ListRefusal } from "@/components/notification-categories/problems";
import type { NotificationCategory } from "@/lib/api/types";

export async function replaceOrgCategoriesAction(
  categories: NotificationCategory[],
): Promise<ListRefusal | Refusal | null> {
  try {
    await Notifications.replaceOrgNotificationCategories({ categories }, await authHeaders());
  } catch (err) {
    const refusal = listRefusal(err) ?? refusalOf(err);
    if (refusal) return refusal;
    throw err;
  }
  revalidatePath("/settings/notifications");
  return null;
}

export async function resetOrgCategoriesAction(): Promise<Refusal | null> {
  return refusable(async () => {
    await Notifications.resetOrgNotificationCategories(await authHeaders());
    revalidatePath("/settings/notifications");
  });
}
