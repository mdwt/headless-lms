import { ShieldCheck } from "lucide-react";

import { EmptyState } from "@/components/data-table/states";
import { UrlPagination } from "@/components/data-table/url-pagination";
import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { parseListParams } from "@/lib/table/parse-list-params";

import { ModerationQueue } from "./_components/moderation-queue";
import { ModerationTabs } from "./_components/moderation-tabs";
import { kindOf, MODERATION_PAGE_SIZE, type ModerationCounts } from "./_lib/queue";

export default async function CommunityModerationTab({
  params,
  searchParams,
}: {
  params: Promise<{ communityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ communityId }, search] = await Promise.all([params, searchParams]);
  await requirePermission("communities:moderate", communityId);
  const { page, pageSize } = parseListParams(search, { pageSize: MODERATION_PAGE_SIZE });
  const kind = kindOf(search.kind);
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
  const items = await serverApi.moderationItems(communityId, {
    ...(kind && { kind }),
    page,
    pageSize,
  });

  return (
    <section className="flex flex-col gap-6">
      <ModerationTabs
        path={`/communities/${communityId}/moderation`}
        search={search}
        kind={kind}
        counts={counts}
      />
      <ModerationQueue
        communityId={communityId}
        spaceNames={Object.fromEntries(spaces.map((space) => [space.id, space.name]))}
        items={items.rows}
        showKind={kind === null}
      />
      <UrlPagination pageSize={pageSize} total={items.total} />
    </section>
  );
}
