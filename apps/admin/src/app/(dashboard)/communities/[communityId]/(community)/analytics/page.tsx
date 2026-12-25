import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { formatNumber } from "@/lib/format";

import { AnalyticsStats } from "../../../../courses/[courseId]/analytics/_components/analytics-stats";

export default async function CommunityAnalyticsTab({
  params,
}: {
  params: Promise<{ communityId: string }>;
}) {
  const { communityId } = await params;
  await requirePermission("communities:moderate", communityId);
  const analytics = await serverApi.communityAnalytics(communityId);

  return (
    <section className="flex flex-col gap-10">
      <AnalyticsStats
        stats={[
          { label: "Members", value: formatNumber(analytics.memberCount) },
          { label: "Active in 30 days", value: formatNumber(analytics.activeMembers) },
          { label: "Chat messages", value: formatNumber(analytics.messagesSent) },
        ]}
      />

      <div className="flex flex-col gap-4">
        <h2 className="text-sm font-medium text-ink">Moderation</h2>
        <AnalyticsStats
          stats={[
            { label: "Flags raised", value: formatNumber(analytics.flagsRaised) },
            { label: "Flags resolved", value: formatNumber(analytics.flagsResolved) },
          ]}
        />
      </div>

      <div className="flex flex-col gap-4">
        <h2 className="text-sm font-medium text-ink">Grants lapsed in 30 days</h2>
        <AnalyticsStats
          stats={[
            { label: "Lapsed", value: formatNumber(analytics.lapsedGrantHolders) },
            { label: "Renewed", value: formatNumber(analytics.renewedGrantHolders) },
          ]}
        />
      </div>
    </section>
  );
}
