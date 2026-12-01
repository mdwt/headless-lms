import { sql, type SQL } from "drizzle-orm";
import {
  MEMBER_ROLE_KEY,
  OWNER_ROLE_KEY,
  type OrgRoleSet,
  type StoredOrgRole,
} from "@headless-lms/core/organizations";
import type { FileUrls } from "@headless-lms/core/assets";
import type { Level, Permission } from "@headless-lms/core/types";

export interface OrganizationsQueryPorts {
  roles: OrgRoleSet;
  fileUrls: Pick<FileUrls, "publicImage">;
}

export function textArray(values: readonly string[]): SQL {
  return sql`${sql.param(values)}::text[]`;
}

export function defaultRoleCte(roles: OrgRoleSet): SQL {
  const rows = roles.defaults.map(
    (role, index) => sql`(${role.key}::text, ${role.name}::text, ${index}::int)`,
  );
  return sql`default_role (key, name, position) as (values ${sql.join(rows, sql`, `)})`;
}

export function roleCte(orgId: string): SQL {
  return sql`role as (
    select coalesce(stored.key, d.key) as key,
      coalesce(stored.name, d.name, base.name, stored.key) as name
    from default_role d
    full join (
      select r.key, r.name, r.base from org_roles r where r.org_id = ${orgId}
    ) stored on stored.key = d.key
    left join default_role base on base.key = stored.base
  )`;
}

export function personCtes(orgId: string): SQL {
  return sql`invite as (
    select distinct on (lower(i.email))
      lower(i.email) as email_key, i.email, i.role, i.status, i.created_at
    from invites i
    where i.org_id = ${orgId}
    order by lower(i.email), (i.status = 'pending') desc, i.created_at desc, i.id desc
  ),
  person as (
    select ou.id, ou.status,
      case when ou.status = 'active' then ou.created_at end as joined_at,
      case when ou.status = 'active' then u.first_name end as first_name,
      case when ou.status = 'active' then u.last_name end as last_name,
      case when ou.status = 'active' then up.display_name end as display_name,
      case when ou.status = 'active' then u.email else inv.email end as email,
      case when ou.status = 'active' and up.image_asset_org_id = ou.org_id
        then up.image_asset_id end as image_asset_id,
      case when inv.status = 'pending' then inv.created_at end as invited_at,
      held.role_key as assigned_role_key,
      coalesce(
        case when ou.status = 'invited' and inv.status = 'pending' then inv.role end,
        held.role_key,
        ${MEMBER_ROLE_KEY}
      ) as org_role_key,
      coalesce(held.role_key = ${OWNER_ROLE_KEY}, false) as is_owner
    from org_users ou
    join users u on u.id = ou.user_id
    left join user_profiles up on up.user_id = u.id
    left join invite inv on inv.email_key = lower(u.email)
    left join role_assignments held
      on held.org_id = ou.org_id and held.org_user_id = ou.id and held.content_id is null
    where ou.org_id = ${orgId}
  )`;
}

export type StoredRoleRecord = {
  key: string;
  name: string | null;
  description: string | null;
  base: string;
  levels: string[] | null;
  permissions: Record<string, boolean>;
  team: boolean | null;
};

export function storedRolesJson(orgId: string): SQL {
  return sql`coalesce(
    (select json_agg(json_build_object(
        'key', r.key,
        'name', r.name,
        'description', r.description,
        'base', r.base,
        'levels', r.levels,
        'permissions', r.permissions,
        'team', r.team))
     from org_roles r
     where r.org_id = ${orgId}),
    '[]'::json
  )`;
}

export function toStoredRole(record: StoredRoleRecord): StoredOrgRole {
  return {
    key: record.key,
    name: record.name,
    description: record.description,
    base: record.base,
    levels: (record.levels as Level[] | null) ?? null,
    permissions: record.permissions as Partial<Record<Permission, boolean>>,
    team: record.team,
  };
}

export function toDate(value: Date | string): Date;
export function toDate(value: Date | string | null): Date | null;
export function toDate(value: Date | string | null): Date | null {
  return value === null ? null : new Date(value);
}
