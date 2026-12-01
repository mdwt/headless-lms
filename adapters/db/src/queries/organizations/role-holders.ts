import { sql } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  ContentType,
  Page,
  RoleHolderListItem,
  RoleHoldersQuery,
} from "@headless-lms/core/types";
import { communityMember, personStanding } from "../access.js";
import type { QueryDb } from "../db.js";
import { pageBounds, toPage, type Counted } from "../page.js";
import { defaultRoleCte, personCtes, roleCte } from "./sql.js";
import type { OrganizationsQueryPorts } from "../organizations.js";

type RoleHolderRecord = Counted & {
  org_user_id: string;
  role_key: string;
  role_name: string;
  content_id: string;
  content_type: ContentType;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  image_asset_id: string | null;
  community_member: boolean | null;
  found: boolean;
};

export async function listRoleHolders(
  db: QueryDb,
  ports: OrganizationsQueryPorts,
  contentId: string,
  query: RoleHoldersQuery,
  scope: QueryScope,
): Promise<Page<RoleHolderListItem>> {
  const orgId = scope.orgId;
  const result = await db.execute<RoleHolderRecord>(sql`
    with ${defaultRoleCte(ports.roles)},
    ${roleCte(orgId)},
    ${personCtes(orgId)},
    holder as (
      select ra.org_user_id, ra.role_key, ra.content_id, ra.content_type, ra.created_at
      from role_assignments ra
      where ra.org_id = ${orgId} and ra.content_id = ${contentId}
    ),
    paged as (
      select h.*,
        (row_number() over (order by h.created_at, h.org_user_id))::int as ordinal
      from holder h
      order by ordinal
      ${pageBounds(query)}
    )
    select counted.total, counted.found, paged.ordinal as position,
      paged.org_user_id, paged.role_key, coalesce(r.name, paged.role_key) as role_name,
      paged.content_id, paged.content_type,
      p.first_name, p.last_name, p.email, p.image_asset_id,
      case when paged.content_type = 'community' then ${communityMember(
        personStanding(ports.roles.defaults, sql`${orgId}`, sql`paged.org_user_id`), sql`paged.content_id`,
      )} end as community_member
    from (
      select count(*)::int as total,
        exists (
          select 1 from content_items ci where ci.org_id = ${orgId} and ci.id = ${contentId}
        ) as found
      from holder
    ) counted
    left join paged on true
    left join person p on p.id = paged.org_user_id
    left join role r on r.key = paged.role_key
    order by paged.ordinal
  `);
  if (!result.rows[0]?.found) {
    throw new NotFoundError("Content", contentId);
  }
  return toPage(result.rows, query, (row) => ({
    orgUserId: row.org_user_id,
    roleKey: row.role_key,
    roleName: row.role_name,
    contentId: row.content_id,
    contentType: row.content_type,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    image: row.image_asset_id
      ? ports.fileUrls.publicImage(orgId, row.org_user_id, row.image_asset_id)
      : null,
    communityMember: row.community_member,
  }));
}
