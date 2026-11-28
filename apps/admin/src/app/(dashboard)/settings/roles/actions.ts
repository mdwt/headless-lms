"use server";

import { revalidatePath } from "next/cache";
import { Roles } from "@headless-lms/sdk";

import { authHeaders } from "@/lib/api/server-call";
import type { OrgRole, RolesQuery } from "@/lib/api/types";

const PICKER_SIZE = 20;

export async function searchRolesAction(query: RolesQuery, search: string): Promise<OrgRole[]> {
  const page = await Roles.listRoles(
    { ...query, page: 1, pageSize: PICKER_SIZE, search: search || undefined },
    await authHeaders(),
  );
  return page.rows;
}

export async function renameRoleAction(input: {
  key: string;
  name: string;
  description: string;
}): Promise<void> {
  await Roles.updateRole(input, await authHeaders());
  revalidatePath("/", "layout");
}
