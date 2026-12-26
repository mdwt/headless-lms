import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { parseListParams } from "@/lib/table/parse-list-params";

import { CommunityMembersTable } from "./_components/community-members-table";

export default async function CommunityMembersTab({
  params,
  searchParams,
}: {
  params: Promise<{ communityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { communityId } = await params;
  const listParams = parseListParams(await searchParams, { pageSize: 20, initialSort: [] });
  const { permissions } = await requirePermission(
    ["communities:read", "communities:moderate"],
    communityId,
  );
  const canGrant = permissions.has("access:write") && permissions.has("people:read");
  const showsEmail = permissions.has("communities:moderate", communityId);
  const page = showsEmail
    ? await serverApi.communityMemberContacts(communityId, listParams)
    : await serverApi.communityMembers(communityId, listParams);
  const draft = canGrant && (await serverApi.getCommunity(communityId)).status === "draft";

  return (
    <CommunityMembersTable
      communityId={communityId}
      draft={draft}
      rows={page.rows}
      total={page.total}
      params={listParams}
      canGrant={canGrant}
      showsEmail={showsEmail}
    />
  );
}
