import { sql, type SQL } from "drizzle-orm";
import type { PermissionReach } from "@headless-lms/core/shared/queries";
import { holdsCommunityGrant, type CommunityStandingOf } from "./access.js";
import { textArray } from "./organizations/sql.js";

export function covers(reach: PermissionReach, contentId: SQL): SQL {
  if (reach.org) {
    return sql`true`;
  }
  return reach.content.length > 0
    ? sql`${contentId} = any(${textArray(reach.content)})`
    : sql`false`;
}

export function standingOf(
  reach: {
    reads: PermissionReach;
    moderates: PermissionReach;
  },
  viewer: { orgId: string; viewerId: string },
): CommunityStandingOf {
  return (communityId) => {
    const reads = covers(reach.reads, communityId);
    const moderatesAnywhere = reach.moderates.org || reach.moderates.content.length > 0;
    return {
      reads,
      moderates: moderatesAnywhere
        ? sql`(${covers(reach.moderates, communityId)} and (${reads} or ${holdsCommunityGrant(
            sql`${viewer.orgId}`,
            sql`${viewer.viewerId}`,
            communityId,
          )}))`
        : sql`false`,
    };
  };
}
