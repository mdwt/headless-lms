"use server";

import { revalidatePath } from "next/cache";
import { Access } from "@headless-lms/sdk";

import { authHeaders } from "@/lib/api/server-call";
import type { ApiKeyRole } from "@/lib/api/types";

const PICKER_SIZE = 20;

export async function searchApiKeyRolesAction(search: string): Promise<ApiKeyRole[]> {
  const page = await Access.listApiKeyRoles(
    { page: 1, pageSize: PICKER_SIZE, search: search || undefined },
    await authHeaders(),
  );
  return page.rows;
}

export async function createApiKeyAction({
  name,
  role,
  expiresInDays,
}: {
  name: string;
  role: string;
  expiresInDays?: number;
}): Promise<{ key: string }> {
  const created = await Access.createApiKey(
    { name, role, ...(expiresInDays !== undefined && { expiresInDays }) },
    await authHeaders(),
  );
  revalidatePath("/settings/api-keys");
  return { key: created.key };
}

export async function deleteApiKeyAction(id: string): Promise<void> {
  await Access.deleteApiKey({ id }, await authHeaders());
  revalidatePath("/settings/api-keys");
}
