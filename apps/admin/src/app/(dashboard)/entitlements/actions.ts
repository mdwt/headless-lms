"use server";

// Server actions for entitlement mutations (also used by the student detail view).

import { revalidatePath } from "next/cache";
import { Content, Entitlements, People } from "@headless-lms/sdk";

import { authHeaders } from "@/lib/api/server-call";
import { personLines } from "@/lib/format";
import { MEMBER_ROLE_KEY } from "@/lib/org-roles";
import type { ContentType, EntitlementRecord } from "@/lib/api/types";

const PICKER_SIZE = 20;

export interface PickerStudent {
  id: string;
  name: string;
  email: string | null;
}

export interface PickerTarget {
  id: string;
  title: string;
  type: ContentType | "bundle";
  itemTitles?: string[];
}

export async function searchStudentsAction(
  search: string,
  withoutAccessTo?: string,
): Promise<PickerStudent[]> {
  const page = await People.listPeople(
    {
      page: 1,
      pageSize: PICKER_SIZE,
      sort: "name",
      search: search || undefined,
      orgRole: MEMBER_ROLE_KEY,
      ...(withoutAccessTo ? { withoutAccessTo } : {}),
    },
    await authHeaders(),
  );
  return page.rows.map((s) => ({ id: s.id, ...personLines(s, "Student") }));
}

export async function searchGrantTargetsAction(search: string): Promise<PickerTarget[]> {
  const headers = await authHeaders();
  const [content, bundles] = await Promise.all([
    Content.listContent(
      { page: 1, pageSize: PICKER_SIZE, sort: "title", search: search || undefined },
      headers,
    ),
    Content.listBundles(
      { page: 1, pageSize: PICKER_SIZE, sort: "name", search: search || undefined },
      headers,
    ),
  ]);
  return [
    ...bundles.rows.map((b) => ({
      id: b.id,
      title: b.name,
      type: "bundle" as const,
      itemTitles: b.items.map((item) => item.title),
    })),
    ...content.rows.map((c) => ({ id: c.id, title: c.title, type: c.type })),
  ];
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
