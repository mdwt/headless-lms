"use server";

// Server action for organization-profile updates.

import { revalidatePath } from "next/cache";
import { Organizations } from "@headless-lms/sdk";

import { refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import type { Organization } from "@/lib/api/types";

export async function updateOrganizationAction(input: {
  name: string;
  slug: string;
}): Promise<Organization | Refusal> {
  return refusableValue(async () => {
    const org = await Organizations.updateOrganization(input, await authHeaders());
    // The org name/slug show up in the app shell (logo, title) and this form, so
    // bust the whole layout tree, not just this page.
    revalidatePath("/", "layout");
    return org;
  });
}
