import { ShieldCheck } from "lucide-react";

import { EmptyState } from "@/components/data-table/states";
import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import type { ModerationKind } from "@/lib/api/types";

import { ModerationQueue, type ModerationCounts } from "./_components/moderation-queue";
import { MODERATION_PAGE_SIZE } from "./_lib/queue";

const KINDS: ModerationKind[] = [
  "pending_post",
  "flagged_post",
  "flagged_comment",
  "flagged_message",
];

export default async function CommunityModerationTab({
  params,
}: {
  params: Promise<{ communityId: string }>;
}) {
  const { communityId } = await params;
  await requirePermission("communities:moderate", communityId);
  const [summary, spaces] = await Promise.all([
    serverApi.communitySummary(communityId),
    serverApi.communitySpaces(communityId),
  ]);
  const { moderation } = summary;
  if (!moderation) {
    return (
      <EmptyState
        icon={<ShieldCheck />}
        title="You're not a member of this community"
        description="You moderate a community while you're a member of it. Ask someone who manages access to give you access to it."
      />
    );
  }

  const counts: ModerationCounts = {
    pending_post: moderation.spaces.reduce((sum, s) => sum + s.pendingPosts, 0),
    flagged_post: moderation.spaces.reduce((sum, s) => sum + s.flaggedPosts, 0),
    flagged_comment: moderation.spaces.reduce((sum, s) => sum + s.flaggedComments, 0),
    flagged_message: moderation.flaggedMessages,
  };
  const kinds = KINDS.filter((kind) => counts[kind] > 0);
  const pages = await Promise.all(
    kinds.map((kind) =>
      serverApi.moderationItems(communityId, { kind, page: 1, pageSize: MODERATION_PAGE_SIZE }),
    ),
  );

  return (
    <ModerationQueue
      communityId={communityId}
      spaceNames={Object.fromEntries(spaces.map((space) => [space.id, space.name]))}
      counts={counts}
      pages={Object.fromEntries(kinds.map((kind, i) => [kind, pages[i]]))}
    />
  );
}
