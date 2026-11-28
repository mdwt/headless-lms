"use server";

// Server actions for entitlement mutations (also used by the student detail view).

import { revalidatePath } from "next/cache";
import { Communities, Content, Entitlements, Events, People } from "@headless-lms/sdk";

import { authHeaders } from "@/lib/api/server-call";
import { personLines } from "@/lib/format";
import type { EntitlementRecord, TargetType } from "@/lib/api/types";

const PICKER_SIZE = 20;

export interface PickerStudent {
  id: string;
  name: string;
  email: string | null;
}

export interface PickerTarget<T extends TargetType = TargetType> {
  id: string;
  title: string;
  type: T;
  itemCount?: number;
}

export async function searchStudentsAction(
  search: string,
  withoutAccessTo?: string,
): Promise<PickerStudent[]> {
  const page = await People.listStudents(
    {
      page: 1,
      pageSize: PICKER_SIZE,
      sort: "name",
      search: search || undefined,
      ...(withoutAccessTo ? { withoutAccessTo } : {}),
    },
    await authHeaders(),
  );
  return page.rows.map((s) => ({ id: s.id, ...personLines(s, "Student") }));
}

export async function searchContentAction<T extends TargetType>(
  search: string,
  types: readonly T[],
): Promise<PickerTarget<T>[]> {
  const headers = await authHeaders();
  const query = { page: 1, pageSize: PICKER_SIZE, search: search || undefined };
  const lists = await Promise.all(
    types.map(async (type: TargetType): Promise<PickerTarget[]> => {
      if (type === "course") {
        const page = await Content.listCourses({ ...query, sort: "title" }, headers);
        return page.rows.map((c) => ({ id: c.id, title: c.title, type }));
      }
      if (type === "download") {
        const page = await Content.listDownloads({ ...query, sort: "title" }, headers);
        return page.rows.map((d) => ({ id: d.id, title: d.title, type }));
      }
      if (type === "community") {
        const page = await Communities.listCommunities({ ...query, sort: "title" }, headers);
        return page.rows.map((c) => ({ id: c.id, title: c.title, type }));
      }
      if (type === "event") {
        const page = await Events.listEvents({ ...query, sort: "title" }, headers);
        return page.rows.map((e) => ({ id: e.id, title: e.title, type }));
      }
      const page = await Content.listBundles({ ...query, sort: "name" }, headers);
      return page.rows.map((b) => ({ id: b.id, title: b.name, type, itemCount: b.itemCount }));
    }),
  );
  return lists.flat() as PickerTarget<T>[];
}

/** A grant targets exactly one of: a single content item or a bundle. */
export interface GrantEntitlementInput {
  orgUserId: string;
  contentId?: string | null;
  bundleId?: string | null;
  expiresAt: string | null;
}

export async function grantEntitlementAction(
  input: GrantEntitlementInput,
): Promise<EntitlementRecord> {
  const entitlement = await Entitlements.grantEntitlement(input, await authHeaders());
  revalidatePath("/entitlements");
  revalidatePath(`/students/${input.orgUserId}`);
  return entitlement;
}

export interface RevokeEntitlementInput {
  orgUserId: string;
  contentId?: string | null;
  bundleId?: string | null;
}

export async function revokeEntitlementAction(
  input: RevokeEntitlementInput,
): Promise<EntitlementRecord> {
  const entitlement = await Entitlements.revokeEntitlement(input, await authHeaders());
  revalidatePath("/entitlements");
  revalidatePath(`/students/${input.orgUserId}`);
  return entitlement;
}
