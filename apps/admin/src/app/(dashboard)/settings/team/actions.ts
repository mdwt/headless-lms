"use server";

// Server actions for people: invites, org roles, item roles, removal and ownership.

import { revalidatePath } from "next/cache";
import { Organizations, People } from "@headless-lms/sdk";

import { refusable, type Refusal } from "@/lib/api/refusal";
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
): Promise<PickerPerson[]> {
  const headers = await authHeaders();
  const query = {
    page: 1,
    pageSize: PICKER_SIZE,
    search: search || undefined,
    sort: "name" as const,
  };
  const [team, students] = await Promise.all([
    People.listTeam(query, headers),
    People.listStudents({ ...query, ...(withoutAccessTo ? { withoutAccessTo } : {}) }, headers),
  ]);
  const people = new Map<string, PickerPerson>();
  for (const person of [...team.rows, ...students.rows]) {
    people.set(person.id, { id: person.id, ...personLines(person) });
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, PICKER_SIZE);
}

export interface OwnershipCandidate extends PickerPerson {
  current: boolean;
}

export async function searchOwnershipCandidatesAction(
  search: string,
): Promise<OwnershipCandidate[]> {
  const page = await People.listTeam(
    { page: 1, pageSize: PICKER_SIZE, search: search || undefined, sort: "name", status: "active" },
    await authHeaders(),
  );
  return page.rows.map((m) => ({
    id: m.id,
    ...personLines(m, "Team member"),
    current: m.isOwner,
  }));
}

function revalidatePeople() {
  revalidatePath("/settings/team");
  revalidatePath("/students");
}

export async function inviteMemberAction(input: { email: string; roleKey: string }): Promise<void> {
  await People.createInvite(input, await authHeaders());
  revalidatePeople();
}

export async function setOrgRoleAction(orgUserId: string, roleKey: string): Promise<void> {
  await People.setOrgRole({ orgUserId, roleKey }, await authHeaders());
  revalidatePeople();
}

export async function assignRoleAction(input: {
  orgUserId: string;
  contentId: string;
  roleKey: string;
}): Promise<void> {
  await People.assignRole(input, await authHeaders());
  revalidatePeople();
}

export async function unassignRoleAction(orgUserId: string, contentId: string): Promise<void> {
  await People.unassignRole({ orgUserId, contentId }, await authHeaders());
  revalidatePeople();
}

export async function resendInviteAction(orgUserId: string): Promise<Refusal | null> {
  return refusable(async () => {
    await People.resendInvite({ orgUserId }, await authHeaders());
    revalidatePeople();
    revalidatePath(`/students/${orgUserId}`);
  });
}

export async function cancelInviteAction(orgUserId: string): Promise<void> {
  await People.cancelInvite({ orgUserId }, await authHeaders());
  revalidatePeople();
}

export async function removePersonAction(orgUserId: string): Promise<void> {
  await People.removePerson({ orgUserId }, await authHeaders());
  revalidatePeople();
}

export async function transferOwnershipAction(input: {
  newOwnerOrgUserId: string;
  previousOwnerRoleKey: string;
}): Promise<void> {
  await Organizations.transferOwnership(input, await authHeaders());
  revalidatePeople();
  revalidatePath("/settings", "layout");
}
