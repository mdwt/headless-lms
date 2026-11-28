import type { SpaceMemberStatus } from "@/lib/api/types";

export type SpaceMembersSearchParams = Record<string, string | string[] | undefined>;

export const SPACE_MEMBERS_PAGE_SIZE = 20;

export const MEMBER_PAGE_KEYS = ["members"];

const PAGE_KEY: Record<SpaceMemberStatus, string> = {
  requested: "requests",
  invited: "invitations",
  active: "members",
  revoked: "removed",
};

export function spaceMembersPageOf(
  search: SpaceMembersSearchParams,
  status: SpaceMemberStatus,
): number {
  const raw = search[PAGE_KEY[status]];
  const page = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(page) && page > 1 ? page : 1;
}

export function spaceMembersHref(
  path: string,
  current: URLSearchParams,
  change: { status: SpaceMemberStatus; page: number } | { search: string },
): string {
  const next = new URLSearchParams(current);
  if ("search" in change) {
    next.delete(PAGE_KEY.active);
    if (change.search) next.set("q", change.search);
    else next.delete("q");
  } else if (change.page > 1) {
    next.set(PAGE_KEY[change.status], String(change.page));
  } else {
    next.delete(PAGE_KEY[change.status]);
  }
  const qs = next.toString();
  return qs ? `${path}?${qs}` : path;
}
