import { sql, type SQL } from "drizzle-orm";
import type { RoleDefinition } from "@headless-lms/core/organizations";
import type { CommunityScope, PermissionReach } from "@headless-lms/core/shared/queries";
import type { GrantStatus } from "@headless-lms/core/types";
import { grantAliasIsActive } from "../sql/grants.js";
import { textArray } from "../sql/values.js";
import { holdsPermission } from "./organizations/sql.js";

export const grantIsActive = grantAliasIsActive;

export function grantStatus(grant: SQL): SQL<GrantStatus> {
  return sql<GrantStatus>`case
    when ${grant}.status = 'revoked' then 'revoked'
    when ${grantIsActive(grant)} then 'active'
    else 'expired'
  end`;
}

function itemsOpenedBy(grant: SQL): SQL {
  return sql`(
    select ${grant}.content_id where ${grant}.content_id is not null
    union all
    select ao_held.content_id
    from bundle_items ao_held
    where ao_held.org_id = ${grant}.org_id and ao_held.bundle_id = ${grant}.bundle_id
  )`;
}

export function grantOpens(grant: SQL, contentId: SQL): SQL {
  return sql`exists (
    select 1 from ${itemsOpenedBy(grant)} ao_item(content_id)
    where ao_item.content_id = ${contentId}
  )`;
}

export function grantOpensItem(orgId: SQL, grant: SQL, contentId: SQL): SQL {
  return sql`(
    ${grant}.content_id = ${contentId}
    or ${grant}.bundle_id = any(array(
      select oc_held.bundle_id from bundle_items oc_held
      where oc_held.org_id = ${orgId} and oc_held.content_id = ${contentId}
    ))
  )`;
}

export function openItems(orgId: SQL): SQL {
  return sql`(
    select oi_grant.org_id, oi_grant.org_user_id, oi_item.content_id,
      oi_grant.id as entitlement_id,
      oi_grant.content_id is not null as direct,
      oi_grant.source, oi_grant.granted_at, oi_grant.expires_at
    from entitlements oi_grant
    cross join lateral ${itemsOpenedBy(sql`oi_grant`)} oi_item(content_id)
    where oi_grant.org_id = ${orgId} and ${grantIsActive(sql`oi_grant`)}
  )`;
}

export function openItemsOf(orgId: SQL, contentId: SQL): SQL {
  return sql`(
    select oi_grant.org_id, oi_grant.org_user_id, ${contentId}::text as content_id,
      oi_grant.id as entitlement_id,
      oi_grant.content_id is not null as direct,
      oi_grant.source, oi_grant.granted_at, oi_grant.expires_at
    from entitlements oi_grant
    where oi_grant.org_id = ${orgId}
      and ${grantIsActive(sql`oi_grant`)}
      and ${grantOpensItem(orgId, sql`oi_grant`, contentId)}
  )`;
}

export function holdsActiveGrant(orgId: SQL, orgUserId: SQL, contentId: SQL): SQL {
  return sql`exists (
    select 1 from entitlements hg_grant
    where hg_grant.org_id = ${orgId}
      and hg_grant.org_user_id = ${orgUserId}
      and ${grantIsActive(sql`hg_grant`)}
      and ${grantOpens(sql`hg_grant`, contentId)}
  )`;
}

export function activeGrantHolders(orgId: SQL, contentId: SQL): SQL {
  return sql`(
    select gh_grant.org_user_id from entitlements gh_grant
    where gh_grant.org_id = ${orgId}
      and ${grantIsActive(sql`gh_grant`)}
      and ${grantOpensItem(orgId, sql`gh_grant`, contentId)}
  )`;
}

function communityPublished(orgId: SQL, communityId: SQL): SQL {
  return sql`exists (
    select 1 from communities cg_community
    where cg_community.org_id = ${orgId}
      and cg_community.id = ${communityId}
      and cg_community.status = 'published'
  )`;
}

export function holdsCommunityGrant(orgId: SQL, orgUserId: SQL, communityId: SQL): SQL {
  return sql`(
    ${communityPublished(orgId, communityId)}
    and ${holdsActiveGrant(orgId, orgUserId, communityId)}
  )`;
}

export function amongCommunityGrantHolders(orgId: SQL, orgUserId: SQL, communityId: SQL): SQL {
  return sql`(
    ${communityPublished(orgId, communityId)}
    and ${orgUserId} in ${activeGrantHolders(orgId, communityId)}
  )`;
}

export function covers(reach: PermissionReach, contentId: SQL): SQL {
  if (reach.org) {
    return sql`true`;
  }
  return reach.content.length > 0
    ? sql`${contentId} = any(${textArray(reach.content)})`
    : sql`false`;
}

export interface CommunityStanding {
  reads: SQL;
  moderates: SQL;
}

export interface Standing {
  orgId: SQL;
  orgUserId: SQL;
  at(communityId: SQL): CommunityStanding;
  granted(communityId: SQL): SQL;
}

export function viewerStanding(scope: CommunityScope): Standing {
  const orgId = sql`${scope.orgId}`;
  const orgUserId = sql`${scope.viewerId}`;
  const reach = scope.communities;
  const moderatesAnywhere = reach.moderates.org || reach.moderates.content.length > 0;
  return {
    orgId,
    orgUserId,
    granted: (communityId) => holdsCommunityGrant(orgId, orgUserId, communityId),
    at: (communityId) => {
      const reads = covers(reach.reads, communityId);
      return {
        reads,
        moderates: moderatesAnywhere
          ? sql`(${covers(reach.moderates, communityId)} and (${reads} or ${holdsCommunityGrant(orgId, orgUserId, communityId)}))`
          : sql`false`,
      };
    },
  };
}

export function personStanding(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
): Standing {
  return {
    orgId,
    orgUserId,
    granted: (communityId) => holdsCommunityGrant(orgId, orgUserId, communityId),
    at: (communityId) => ({
      reads: holdsPermission(defaults, "communities:read", orgId, orgUserId, communityId),
      moderates: holdsPermission(defaults, "communities:moderate", orgId, orgUserId, communityId),
    }),
  };
}

export function peopleStanding(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
): Standing {
  return {
    ...personStanding(defaults, orgId, orgUserId),
    granted: (communityId) => amongCommunityGrantHolders(orgId, orgUserId, communityId),
  };
}

export function communityMember(who: Standing, communityId: SQL): SQL {
  return sql`(${who.at(communityId).reads} or ${who.granted(communityId)})`;
}

export function opensEverySpace(who: Standing, communityId: SQL): SQL {
  const { reads, moderates } = who.at(communityId);
  return sql`(${reads} or (${moderates} and ${who.granted(communityId)}))`;
}

export function opensSpace(who: Standing, spaceId: SQL): SQL {
  const communityId = sql`os_space.community_id`;
  const { reads, moderates } = who.at(communityId);
  return sql`exists (
    select 1 from spaces os_space
    where os_space.org_id = ${who.orgId}
      and os_space.id = ${spaceId}
      and (
        ${reads}
        or (
          ${who.granted(communityId)}
          and (
            ${moderates}
            or os_space.access_rule = 'all_members'
            or exists (
              select 1 from space_members os_place
              where os_place.org_id = os_space.org_id
                and os_place.space_id = os_space.id
                and os_place.org_user_id = ${who.orgUserId}
                and os_place.status = 'active'
            )
          )
        )
      )
  )`;
}
