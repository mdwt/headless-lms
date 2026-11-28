import type { ReactNode } from "react";

import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";

import { CommunityHeader } from "../_components/community-header";

export default async function CommunityLayout({
  params,
  children,
}: {
  params: Promise<{ communityId: string }>;
  children: ReactNode;
}) {
  const { communityId } = await params;
  await requirePermission(["communities:read", "communities:moderate"], communityId);

  const [community, summary] = await Promise.all([
    serverApi.getCommunity(communityId),
    serverApi.communitySummary(communityId),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <CommunityHeader
        community={community}
        stats={{ spaceCount: summary.spaces ?? 0, memberCount: summary.members }}
      />
      {children}
    </div>
  );
}
