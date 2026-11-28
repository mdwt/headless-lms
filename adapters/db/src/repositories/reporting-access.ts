import { sql, type SQL } from "drizzle-orm";
import { entitlements } from "../schema/entitlements.js";
import { oneOf } from "./grant-covers.js";

export type GrantedContentType = "course" | "download" | "community" | "event";

export function grantOpensItem(orgId: string, contentId: string, type: GrantedContentType): SQL {
  return sql`(
    exists (
      select 1 from content_items ci
      where ci.org_id = ${orgId} and ci.id = ${contentId} and ci.type = ${type}
    )
    and (
      ${entitlements.contentId} = ${contentId}
      or ${entitlements.bundleId} = any (array(
        select bi.bundle_id from bundle_items bi
        where bi.org_id = ${orgId} and bi.content_id = ${contentId}
      ))
    )
  )`;
}

export function activeGrantCovers(
  orgId: SQL,
  orgUserId: SQL,
  contentId: SQL,
  type: GrantedContentType,
): SQL {
  return sql`exists (
    select 1 from content_access ca
    join content_items ci on ci.org_id = ca.org_id and ci.id = ca.content_id and ci.type = ${type}
    where ca.org_id = ${orgId}
      and ca.org_user_id = ${orgUserId}
      and ca.content_id = ${contentId}
  )`;
}

export function communityPublished(orgId: SQL, communityId: SQL): SQL {
  return sql`exists (
    select 1 from communities pc
    where pc.org_id = ${orgId} and pc.id = ${communityId} and pc.status = 'published'
  )`;
}

export function holdsCommunity(orgId: SQL, orgUserId: SQL, communityId: SQL): SQL {
  return sql`(${communityPublished(orgId, communityId)} and ${activeGrantCovers(orgId, orgUserId, communityId, "community")})`;
}

export function communityMember(
  orgId: SQL,
  orgUserId: SQL,
  communityId: SQL,
  readerIds: readonly string[],
): SQL {
  return sql`(${oneOf(orgUserId, readerIds)} or ${holdsCommunity(orgId, orgUserId, communityId)})`;
}
