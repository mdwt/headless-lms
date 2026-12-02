"use server";

// Server actions for people: invites, org roles, item roles, removal and ownership.

import { revalidatePath } from "next/cache";
import { Organizations, People } from "@headless-lms/sdk";

import { refusable, refusableValue, type Refusal } from "@/lib/api/refusal";
import { authHeaders } from "@/lib/api/server-call";
import { personLines } from "@/lib/format";

const PICKER_SIZE = 20;

export interface PickerPerson {
  id: string;
  name: string;
  email: string | null;
}

export async function searchPeopleAction(
  search: string,
  withoutAccessTo?: string,
): Promise<PickerPerson[] | Refusal> {
  return refusableValue(async () => {
    const page = await People.listPeople(
      {
        page: 1,
        pageSize: PICKER_SIZE,
        search: search || undefined,
        sort: "name",
        ...(withoutAccessTo ? { withoutAccessTo } : {}),
      },
      await authHeaders(),
    );
    return page.rows.map((person) => ({ id: person.id, ...personLines(person) }));
  });
}

export async function searchOwnershipCandidatesAction(
  search: string,
  excludeEmail: string,
): Promise<PickerPerson[] | Refusal> {
  return refusableValue(async () => {
    const page = await People.listPeople(
      {
        page: 1,
        pageSize: PICKER_SIZE,
        search: search || undefined,
        sort: "name",
        status: "active",
        team: true,
      },
      await authHeaders(),
    );
    return page.rows
      .filter((m) => !m.isOwner && m.email?.toLowerCase() !== excludeEmail.toLowerCase())
      .map((m) => ({ id: m.id, ...personLines(m, "Team member") }));
  });
}

function revalidatePeople() {
  revalidatePath("/settings/team");
  revalidatePath("/students");
}

export async function inviteMemberAction(input: {
  email: string;
  roleKey?: string;
}): Promise<Refusal | null> {
  return refusable(async () => {
    await People.createInvite(input, await authHeaders());
    revalidatePeople();
  });
}

export async function setOrgRoleAction(
  orgUserId: string,
  roleKey: string,
): Promise<Refusal | null> {
  return refusable(async () => {
    await People.setOrgRole({ orgUserId, roleKey }, await authHeaders());
    revalidatePeople();
  });
}

export async function assignRoleAction(input: {
  orgUserId: string;
  contentId: string;
  roleKey: string;
}): Promise<Refusal | null> {
  return refusable(async () => {
    await People.assignRole(input, await authHeaders());
    revalidatePeople();
  });
}

export async function unassignRoleAction(
  orgUserId: string,
  contentId: string,
): Promise<Refusal | null> {
  return refusable(async () => {
    await People.unassignRole({ orgUserId, contentId }, await authHeaders());
    revalidatePeople();
  });
}

export async function resendInviteAction(orgUserId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await People.resendInvite({ orgUserId }, await authHeaders());
    revalidatePeople();
    revalidatePath(`/students/${orgUserId}`);
  });
}

export async function cancelInviteAction(orgUserId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await People.cancelInvite({ orgUserId }, await authHeaders());
    revalidatePeople();
  });
}

export async function removePersonAction(orgUserId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await People.removePerson({ orgUserId }, await authHeaders());
    revalidatePeople();
  });
}

export async function transferOwnershipAction(input: {
  newOwnerOrgUserId: string;
  previousOwnerRoleKey: string;
}): Promise<Refusal | null> {
  return refusable(async () => {
    await Organizations.transferOwnership(input, await authHeaders());
    revalidatePeople();
    revalidatePath("/settings", "layout");
  });
}
