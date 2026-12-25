"use server";

import { revalidatePath } from "next/cache";
import { Access } from "@headless-lms/sdk";

import { refusable, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";

export async function revokeConnectedAppAction(clientId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Access.revokeConnectedApp({ clientId }, await authHeaders());
    revalidatePath("/settings/connected-apps");
  });
}
