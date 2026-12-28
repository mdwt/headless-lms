import type { SpaceMemberStatus } from "@/lib/api/types";

export type RosterSearchParams = Record<string, string | string[] | undefined>;

export const ROSTER_PAGE_SIZE = 20;

export const MEMBER_PAGE_KEYS = ["members"];

const PAGE_KEY: Record<SpaceMemberStatus, string> = {
  requested: "requests",
  invited: "invitations",
  active: "members",
  revoked: "removed",
};

export function rosterPageOf(search: RosterSearchParams, status: SpaceMemberStatus): number {
  const raw = search[PAGE_KEY[status]];
  const page = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(page) && page > 1 ? Math.min(page, Number.MAX_SAFE_INTEGER) : 1;
}

export function rosterHref(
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
