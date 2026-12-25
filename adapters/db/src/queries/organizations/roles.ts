import { sql, type SQL } from "drizzle-orm";
import type { RolesScope, StoredOrgRole } from "@headless-lms/core/organizations";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { RoleDetail } from "@headless-lms/core/types";
import type { QueryDb } from "../db.js";
import { defaultRoleCte, personCtes, roleGrantsOnly } from "./sql.js";
import type { OrganizationsQueryPorts } from "../organizations.js";

type RoleRecord = Omit<StoredOrgRole, "base"> & {
  base: string | null;
  holders: number;
};

async function readRoles(
  db: QueryDb,
  ports: OrganizationsQueryPorts,
  orgId: string,
  only?: SQL,
): Promise<RoleDetail[]> {
  const result = await db.execute<RoleRecord>(sql`
    with ${defaultRoleCte(ports.roles)},
    ${personCtes(orgId)},
    held as (
      select p.id as org_user_id, p.org_role_key as role_key from person p
      union
      select ra.org_user_id, ra.role_key
      from role_assignments ra
      where ra.org_id = ${orgId} and ra.content_id is not null
      union
      select ou.id, i.role
      from invites i
      join users u on lower(u.email) = lower(i.email)
      join org_users ou on ou.org_id = i.org_id and ou.user_id = u.id
      where i.org_id = ${orgId} and i.status = 'pending'
    ),
    holder_count as (
      select held.role_key, count(*)::int as holders from held group by held.role_key
    )
    select coalesce(stored.key, d.key) as key,
      stored.name, stored.description, stored.base, stored.levels, stored.permissions, stored.team,
      coalesce(hc.holders, 0) as holders
    from default_role d
    full join (select r.* from org_roles r where r.org_id = ${orgId}) stored on stored.key = d.key
    left join holder_count hc on hc.role_key = coalesce(stored.key, d.key)
    where (d.key is not null or stored.base in (select b.key from default_role b))
      ${only ? sql`and ${only}` : sql``}
    order by d.position nulls last, stored.created_at, stored.key
  `);
  return result.rows.map(({ holders, base, ...stored }) => {
    const role = ports.roles.detail(
      stored.key,
      base === null ? undefined : { ...stored, base },
      holders,
    );
    if (!role) {
      throw new Error(`role ${stored.key} is not in the role set`);
    }
    return role;
  });
}

export function listRoles(
  db: QueryDb,
  ports: OrganizationsQueryPorts,
  scope: RolesScope,
): Promise<RoleDetail[]> {
  return readRoles(
    db,
    ports,
    scope.orgId,
    scope.grantable
      ? roleGrantsOnly(
          ports.roles.defaults,
          sql`${scope.orgId}`,
          sql`coalesce(stored.key, d.key)`,
          scope.grantable,
        )
      : undefined,
  );
}

export async function getRole(
  db: QueryDb,
  ports: OrganizationsQueryPorts,
  key: string,
  scope: QueryScope,
): Promise<RoleDetail> {
  const [role] = await readRoles(db, ports, scope.orgId, sql`coalesce(stored.key, d.key) = ${key}`);
  if (!role) {
    throw new NotFoundError("Role", key);
  }
  return role;
}
