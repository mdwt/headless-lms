import type { Person } from "@/lib/api/types";

export type InviteState = "active" | "invited" | "not_invited";

export function inviteState(person: Pick<Person, "status" | "invitedAt">): InviteState {
  if (person.status === "active") return "active";
  return person.invitedAt === null ? "not_invited" : "invited";
}
