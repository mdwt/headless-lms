import type { ReactNode } from "react";

import { requirePermission } from "@/lib/auth/server-permissions";
import { found } from "@/lib/api/found";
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

  const community = await found(serverApi.getCommunity(communityId));

  return (
    <div className="flex flex-col gap-8">
      <CommunityHeader
        community={community}
        stats={{ spaceCount: community.spaceCount, memberCount: community.memberCount }}
      />
      {children}
    </div>
  );
}
