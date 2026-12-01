import { sql, type SQL } from "drizzle-orm";
import type { RoleDefinition } from "@headless-lms/core/organizations";
import type { GrantStatus } from "@headless-lms/core/types";
import { holdsPermission } from "./organizations/sql.js";

export function grantIsActive(grant: SQL): SQL {
  return sql`(${grant}.status = 'active' and (${grant}.expires_at is null or ${grant}.expires_at > now()))`;
}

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

export function holdsActiveGrant(orgId: SQL, orgUserId: SQL, contentId: SQL): SQL {
  return sql`exists (
    select 1 from entitlements hg_grant
    where hg_grant.org_id = ${orgId}
      and hg_grant.org_user_id = ${orgUserId}
      and ${grantIsActive(sql`hg_grant`)}
      and ${grantOpens(sql`hg_grant`, contentId)}
  )`;
}

export function holdsCommunityGrant(orgId: SQL, orgUserId: SQL, communityId: SQL): SQL {
  return sql`(
    exists (
      select 1 from communities cg_community
      where cg_community.org_id = ${orgId}
        and cg_community.id = ${communityId}
        and cg_community.status = 'published'
    )
    and ${holdsActiveGrant(orgId, orgUserId, communityId)}
  )`;
}

export interface CommunityStanding {
  reads: SQL;
  moderates: SQL;
}

export type CommunityStandingOf = (communityId: SQL) => CommunityStanding;

export function assignedStanding(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
): CommunityStandingOf {
  return (communityId) => ({
    reads: holdsPermission(defaults, "communities:read", orgId, orgUserId, communityId),
    moderates: holdsPermission(defaults, "communities:moderate", orgId, orgUserId, communityId),
  });
}

export function communityMemberWith(
  standing: CommunityStandingOf,
  orgId: SQL,
  orgUserId: SQL,
  communityId: SQL,
): SQL {
  return sql`(${standing(communityId).reads} or ${holdsCommunityGrant(orgId, orgUserId, communityId)})`;
}

export function opensEverySpaceWith(
  standing: CommunityStandingOf,
  orgId: SQL,
  orgUserId: SQL,
  communityId: SQL,
): SQL {
  const { reads, moderates } = standing(communityId);
  return sql`(${reads} or (${moderates} and ${holdsCommunityGrant(orgId, orgUserId, communityId)}))`;
}

export function opensSpaceWith(
  standing: CommunityStandingOf,
  orgId: SQL,
  orgUserId: SQL,
  spaceId: SQL,
): SQL {
  const communityId = sql`os_space.community_id`;
  const { reads, moderates } = standing(communityId);
  return sql`exists (
    select 1 from spaces os_space
    where os_space.org_id = ${orgId}
      and os_space.id = ${spaceId}
      and (
        ${reads}
        or (
          ${holdsCommunityGrant(orgId, orgUserId, communityId)}
          and (
            ${moderates}
            or os_space.access_rule = 'all_members'
            or exists (
              select 1 from space_members os_place
              where os_place.org_id = os_space.org_id
                and os_place.space_id = os_space.id
                and os_place.org_user_id = ${orgUserId}
                and os_place.status = 'active'
            )
          )
        )
      )
  )`;
}

export function communityMember(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
  communityId: SQL,
): SQL {
  return communityMemberWith(
    assignedStanding(defaults, orgId, orgUserId),
    orgId,
    orgUserId,
    communityId,
  );
}

export function opensEverySpace(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
  communityId: SQL,
): SQL {
  return opensEverySpaceWith(
    assignedStanding(defaults, orgId, orgUserId),
    orgId,
    orgUserId,
    communityId,
  );
}

export function opensSpace(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
  spaceId: SQL,
): SQL {
  return opensSpaceWith(assignedStanding(defaults, orgId, orgUserId), orgId, orgUserId, spaceId);
}
