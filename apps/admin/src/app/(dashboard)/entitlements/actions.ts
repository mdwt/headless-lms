"use server";

// Server actions for entitlement mutations (also used by the student detail view).

import { revalidatePath } from "next/cache";
import { Content, Entitlements, People } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import { getPermissions } from "@/lib/auth/server-permissions";
import { CONTENT_READS } from "@/lib/permissions";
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
  draft?: boolean;
}

export async function searchStudentsAction(
  search: string,
  withoutAccessTo?: string,
): Promise<PickerStudent[] | Refusal> {
  return refusableValue(async () => {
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
  });
}

export async function searchGrantTargetsAction(search: string): Promise<PickerTarget[] | Refusal> {
  return refusableValue(async () => {
    const [headers, permissions] = await Promise.all([authHeaders(), getPermissions()]);
    const [content, bundles] = await Promise.all([
      permissions.anywhereAny(CONTENT_READS)
        ? Content.listContent(
            { page: 1, pageSize: PICKER_SIZE, sort: "title", search: search || undefined },
            headers,
          )
        : null,
      permissions.anywhere("bundles:read")
        ? Content.listBundles(
            { page: 1, pageSize: PICKER_SIZE, sort: "name", search: search || undefined },
            headers,
          )
        : null,
    ]);
    return [
      ...(bundles?.rows ?? []).map((b) => ({
        id: b.id,
        title: b.name,
        type: "bundle" as const,
        itemTitles: b.items.map((item) => item.title),
      })),
      ...(content?.rows ?? []).map((c) => ({
        id: c.id,
        title: c.title,
        type: c.type,
        draft: c.status === "draft",
      })),
    ];
  });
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
): Promise<Refusal | null> {
  const refusal = await refusable(async () => {
    await Entitlements.grantEntitlement(input, await authHeaders());
  });
  if (!refusal) {
    revalidatePath("/entitlements");
    revalidatePath(`/students/${input.orgUserId}`);
  }
  return refusal;
}

export interface RevokeEntitlementInput {
  orgUserId: string;
  contentId?: string | null;
  bundleId?: string | null;
}

export async function revokeEntitlementAction(
  input: RevokeEntitlementInput,
): Promise<EntitlementRecord | Refusal> {
  return refusableValue(async () => {
    const entitlement = await Entitlements.revokeEntitlement(input, await authHeaders());
    revalidatePath("/entitlements");
    revalidatePath(`/students/${input.orgUserId}`);
    return entitlement;
  });
}
