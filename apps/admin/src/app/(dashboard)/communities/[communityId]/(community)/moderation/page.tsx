import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";

import { ModerationQueue } from "./_components/moderation-queue";
import { QUEUE_STEP } from "./_lib/queue";

export default async function CommunityModerationTab({
  params,
}: {
  params: Promise<{ communityId: string }>;
}) {
  const { communityId } = await params;
  await requirePermission("communities:moderate", communityId);
  const moderation = await serverApi.communityModeration(communityId, QUEUE_STEP);

  return <ModerationQueue communityId={communityId} moderation={moderation} />;
}
