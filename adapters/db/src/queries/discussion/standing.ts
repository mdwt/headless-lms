import { sql, type SQL } from "drizzle-orm";
import type { CommunityScope, PermissionReach } from "@headless-lms/core/discussion";
import type { CommunityStandingOf } from "../access.js";
import { textArray } from "../organizations/sql.js";

export function reaches(held: PermissionReach, contentId: SQL): SQL {
  return held.org ? sql`true` : sql`(${contentId} = any(${textArray(held.content)}))`;
}

export function standingOf(scope: CommunityScope): CommunityStandingOf {
  return (communityId) => ({
    reads: reaches(scope.reads, communityId),
    moderates: reaches(scope.moderates, communityId),
  });
}

export function communityExists(orgId: SQL, communityId: SQL): SQL {
  return sql`exists (
    select 1 from communities ce_community
    where ce_community.org_id = ${orgId} and ce_community.id = ${communityId}
  )`;
}
