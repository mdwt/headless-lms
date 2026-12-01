import { Users } from "lucide-react";

import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import type { SpaceMemberStatus } from "@/lib/api/types";

import { SpaceMembers } from "./_components/space-members";
import { ROSTER_PAGE_SIZE, rosterPageOf, type RosterSearchParams } from "./_lib/roster-url";

export default async function SpaceMembersTab({
  params,
  searchParams,
}: {
  params: Promise<{ communityId: string; spaceId: string }>;
  searchParams: Promise<RosterSearchParams>;
}) {
  const { communityId, spaceId } = await params;
  await requirePermission("communities:moderate", communityId);
  const space = await serverApi.getSpace(communityId, spaceId);

  if (space.accessRule === "all_members") {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-line px-6 text-center">
        <Users className="size-5 text-ink-3" aria-hidden />
        <div className="flex flex-col gap-1.5">
          <h2 className="text-base font-medium tracking-tight text-ink">Open to every member</h2>
          <p className="max-w-[44ch] text-sm text-pretty text-ink-3">
            Everyone who holds the community can open this space, so there&apos;s no member list to
            manage. Make it by request or by invite to choose who&apos;s in.
          </p>
        </div>
      </div>
    );
  }

  const search = await searchParams;
  const waiting: SpaceMemberStatus = space.accessRule === "by_invite" ? "invited" : "requested";
  const query = typeof search.q === "string" ? search.q : "";
  const [pending, members] = await Promise.all([
    serverApi.spaceMembers(communityId, spaceId, {
      status: waiting,
      page: rosterPageOf(search, waiting),
      pageSize: ROSTER_PAGE_SIZE,
    }),
    serverApi.spaceMembers(communityId, spaceId, {
      status: "active",
      page: rosterPageOf(search, "active"),
      pageSize: ROSTER_PAGE_SIZE,
      search: query,
    }),
  ]);

  return (
    <SpaceMembers
      communityId={communityId}
      space={space}
      waiting={{ status: waiting, page: pending }}
      members={members}
      activeCount={pending.counts.active}
      search={query}
    />
  );
}
