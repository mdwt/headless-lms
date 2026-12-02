import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { ShieldCheck } from "lucide-react";

import { EmptyState } from "@/components/data-table/states";
import { requirePermission } from "@/lib/auth/server-permissions";
import { ApiError } from "@/lib/api/http";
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
  const { permissions } = await requirePermission(
    ["communities:read", "communities:moderate"],
    communityId,
  );

  const community = await serverApi.getCommunity(communityId).catch((err: unknown) => {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  });
  if (!community) {
    if (!permissions.has("communities:moderate", communityId)) notFound();
    return (
      <EmptyState
        icon={<ShieldCheck />}
        title="You're not a member of this community"
        description="You moderate a community while you're a member of it. Ask someone who manages access to give you access to it."
      />
    );
  }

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
