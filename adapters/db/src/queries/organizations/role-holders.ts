import { sql } from "drizzle-orm";
import type { StoredOrgRole } from "@headless-lms/core/organizations";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type {
  ContentType,
  OrgUserStatus,
  Page,
  RoleHolderListItem,
  RoleHoldersQuery,
} from "@headless-lms/core/types";
import { holdsActiveGrant } from "../access.js";
import type { QueryDb } from "../db.js";
import { pageBounds, toPage, type Counted } from "../page.js";
import {
  defaultRoleCte,
  personCtes,
  roleCte,
  storedRolesJson,
  type OrganizationsQueryPorts,
} from "./sql.js";

type RoleHolderRecord = Counted & {
  stored_roles: StoredOrgRole[];
  org_user_id: string;
  role_key: string;
  role_name: string;
  content_id: string;
  content_type: ContentType;
  status: OrgUserStatus;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  image_asset_id: string | null;
  assigned_role_key: string | null;
  holds_community: boolean;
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
    select counted.total, counted.stored_roles, paged.ordinal as position,
      paged.org_user_id, paged.role_key, coalesce(r.name, paged.role_key) as role_name,
      paged.content_id, paged.content_type,
      p.status, p.first_name, p.last_name, p.email, p.image_asset_id, p.assigned_role_key,
      (
        exists (
          select 1 from communities c
          where c.org_id = ${orgId} and c.id = paged.content_id and c.status = 'published'
        )
        and ${holdsActiveGrant(sql`${orgId}`, sql`paged.org_user_id`, sql`paged.content_id`)}
      ) as holds_community
    from (
      select count(*)::int as total, ${storedRolesJson(orgId)} as stored_roles from holder
    ) counted
    left join paged on true
    left join person p on p.id = paged.org_user_id
    left join role r on r.key = paged.role_key
    order by paged.ordinal
  `);
  const stored = result.rows[0]?.stored_roles ?? [];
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
    communityMember:
      row.content_type === "community"
        ? row.holds_community ||
          (row.status === "active" &&
            ports.roles.holds(
              "communities:read",
              row.content_id,
              [
                ...(row.assigned_role_key
                  ? [{ roleKey: row.assigned_role_key, contentId: null, contentType: null }]
                  : []),
                { roleKey: row.role_key, contentId: row.content_id, contentType: row.content_type },
              ],
              stored,
            ))
        : null,
  }));
}
