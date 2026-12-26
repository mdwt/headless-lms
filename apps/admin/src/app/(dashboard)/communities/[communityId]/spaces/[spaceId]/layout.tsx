import type { ReactNode } from "react";
import { notFound } from "next/navigation";

import { requirePermission } from "@/lib/auth/server-permissions";
import { foundById } from "@/lib/api/found";
import { serverApi } from "@/lib/api/server";

import { SpaceHeader } from "./_components/space-header";

export default async function SpaceLayout({
  params,
  children,
}: {
  params: Promise<{ communityId: string; spaceId: string }>;
  children: ReactNode;
}) {
  const { communityId, spaceId } = await params;
  await requirePermission(["communities:read", "communities:moderate"], communityId);
  const [community, space] = await foundById(
    Promise.all([serverApi.getCommunity(communityId), serverApi.getSpace(spaceId)]),
  );
  if (space.communityId !== communityId) notFound();

  return (
    <div className="flex flex-col gap-8">
      <SpaceHeader community={community} space={space} />
      {children}
    </div>
  );
}
