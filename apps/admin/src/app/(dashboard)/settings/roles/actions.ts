"use server";

import { revalidatePath } from "next/cache";
import { Roles } from "@headless-lms/sdk";

import { refusable, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";

export async function renameRoleAction(input: {
  key: string;
  name: string;
  description: string;
}): Promise<Refusal | null> {
  return refusable(async () => {
    await Roles.updateRole(input, await authHeaders());
    revalidatePath("/", "layout");
  });
}

export async function createRoleAction(input: {
  base: string;
  name: string;
  description: string;
}): Promise<Refusal | null> {
  return refusable(async () => {
    await Roles.createRole(input, await authHeaders());
    revalidatePath("/", "layout");
  });
}

export async function resetRoleAction(key: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Roles.resetRole({ key }, await authHeaders());
    revalidatePath("/", "layout");
  });
}

export async function deleteRoleAction(key: string): Promise<Refusal | null> {
  return refusable(async () => {
    await Roles.deleteRole({ key }, await authHeaders());
    revalidatePath("/", "layout");
  });
}
