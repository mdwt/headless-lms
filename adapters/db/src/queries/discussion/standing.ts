import { sql, type SQL } from "drizzle-orm";
import type { ContentReach, PermissionReach } from "@headless-lms/core/discussion";
import type { CommunityStandingOf } from "../access.js";
import { textArray } from "../organizations/sql.js";

export function reaches(reach: PermissionReach, contentId: SQL): SQL {
  if (reach.org) {
    return sql`true`;
  }
  if (reach.content.length === 0) {
    return sql`false`;
  }
  return sql`(${contentId} = any(${textArray(reach.content)}))`;
}

export function standingOf(reach: ContentReach): CommunityStandingOf {
  return (communityId) => ({
    reads: reaches(reach.reads, communityId),
    moderates: reaches(reach.moderates, communityId),
  });
}

export function communityExists(orgId: SQL, communityId: SQL): SQL {
  return sql`exists (
    select 1 from communities ce_community
    where ce_community.org_id = ${orgId} and ce_community.id = ${communityId}
  )`;
}
