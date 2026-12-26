import { sql, type SQL } from "drizzle-orm";
import {
  ALL_PERMISSIONS,
  MEMBER_ROLE_KEY,
  ORGANIZATION_SETTINGS_NAMESPACE,
  OWNER_ROLE_KEY,
  PERMISSIONS,
  withImplied,
  type OrgRoleSet,
  type RoleDefinition,
} from "@headless-lms/core/organizations";
import type { OrgUserStatus, Permission } from "@headless-lms/core/types";
import { contains } from "../../sql/contains.js";
import { textArray } from "../../sql/values.js";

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

export function platformAccountShown(person: SQL, alias: SQL): SQL {
  return sql`left join lateral (
    select pa_setting.value -> 'platformAccount' ->> 'firstName' as first_name,
      pa_setting.value -> 'platformAccount' ->> 'lastName' as last_name,
      pa_setting.value -> 'platformAccount' ->> 'email' as email
    from organizations pa_org
    join settings pa_setting
      on pa_setting.org_id = pa_org.id
      and pa_setting.namespace = ${ORGANIZATION_SETTINGS_NAMESPACE}
      and pa_setting.scope_id = pa_org.id
    where pa_org.id = ${person}.org_id
      and pa_org.created_by = ${person}.user_id
      and pa_setting.value -> 'platformAccount' is not null
  ) ${alias} on true`;
}

export function profileColumns(
  person: SQL,
  user: SQL,
  profile: SQL,
  shown: SQL,
  invited: SQL,
): SQL {
  const active = sql`${person}.status = 'active'`;
  const platform = sql`${shown}.email is not null`;
  return sql`case when ${active} then case when ${platform} then ${shown}.first_name else ${user}.first_name end
        else ${invited}.first_name end as first_name,
      case when ${active} then case when ${platform} then ${shown}.last_name else ${user}.last_name end
        else ${invited}.last_name end as last_name,
      case when ${active} and ${platform} then
        nullif(concat_ws(' ', nullif(${shown}.first_name, ''), nullif(${shown}.last_name, '')), '')
      when ${active} then coalesce(
        nullif(regexp_replace(${profile}.display_name, '^\\s+|\\s+$', '', 'g'), ''),
        nullif(concat_ws(' ', nullif(${user}.first_name, ''), nullif(${user}.last_name, '')), '')
      )
      else nullif(concat_ws(' ', nullif(${invited}.first_name, ''), nullif(${invited}.last_name, '')), '')
      end as display_name,
      case when ${active} then ${profile}.headline end as headline,
      case when ${active} then ${profile}.bio end as bio,
      case when ${active} and ${profile}.image_asset_org_id = ${person}.org_id
        then ${profile}.image_asset_id end as image_asset_id`;
}

export function personNameMatches(person: SQL, search: string): SQL {
  return sql`(
    ${contains(sql`${person}.first_name`, search)}
    or ${contains(sql`${person}.last_name`, search)}
    or ${contains(sql`concat_ws(' ', ${person}.first_name, ${person}.last_name)`, search)}
    or ${contains(sql`${person}.display_name`, search)}
  )`;
}

export function personCtes(orgId: string): SQL {
  return sql`invite as (
    select distinct on (lower(i.email))
      lower(i.email) as email_key, i.email, i.first_name, i.last_name, i.role, i.status, i.created_at
    from invites i
    where i.org_id = ${orgId}
    order by lower(i.email), (i.status = 'pending') desc, i.created_at desc, i.id desc
  ),
  person as (
    select ou.id, ou.status,
      case when ou.status = 'active' then ou.updated_at end as joined_at,
      ${profileColumns(sql`ou`, sql`u`, sql`up`, sql`pa`, sql`inv`)},
      case when ou.status = 'active' then coalesce(pa.email, u.email) else inv.email end as email,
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
    ${platformAccountShown(sql`ou`, sql`pa`)}
    left join invite inv on inv.email_key = lower(u.email)
    left join role_assignments held
      on held.org_id = ou.org_id and held.org_user_id = ou.id and held.content_id is null
    where ou.org_id = ${orgId}
  )`;
}

function defaultRoles(defaults: readonly RoleDefinition[], alias: SQL): SQL {
  const roles = JSON.stringify(
    defaults.map(({ key, name, team, levels, permissions }) => ({
      key,
      name,
      team,
      levels,
      permissions,
    })),
  );
  return sql`jsonb_to_recordset(${roles}::jsonb)
    as ${alias}(key text, name text, team boolean, levels text[], permissions text[])`;
}

function resolvedRole(defaults: readonly RoleDefinition[], orgId: SQL, roleKey: SQL): SQL {
  return sql`(
    select rr_key.key,
      coalesce(rr_stored.name, rr_own.name, rr_base.name) as name,
      coalesce(rr_stored.team, rr_own.team, rr_base.team) as team,
      case
        when rr_key.key in (${OWNER_ROLE_KEY}, ${MEMBER_ROLE_KEY}) then array['org']::text[]
        else coalesce(rr_stored.levels, rr_base.levels)
      end as levels,
      coalesce(rr_stored.permissions, '{}'::jsonb) as chosen,
      rr_base.permissions as base_permissions
    from (select ${roleKey}::text as key) rr_key
    left join org_roles rr_stored on rr_stored.org_id = ${orgId} and rr_stored.key = rr_key.key
    left join ${defaultRoles(defaults, sql`rr_own`)} on rr_own.key = rr_key.key
    join ${defaultRoles(defaults, sql`rr_base`)} on rr_base.key = coalesce(rr_stored.base, rr_key.key)
  )`;
}

export function holdsTeamRole(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
  orgRoleKey: SQL,
): SQL {
  return sql`(
    ${orgRoleKey} in (
      select tr_key.key
      from (
        select tr_default.key from ${defaultRoles(defaults, sql`tr_default`)}
        union
        select tr_stored.key from org_roles tr_stored where tr_stored.org_id = ${orgId}
      ) tr_key
      cross join lateral ${resolvedRole(defaults, orgId, sql`tr_key.key`)} tr_org
      where tr_org.team
    )
    or exists (
      select 1
      from role_assignments tr_held
      cross join lateral ${resolvedRole(defaults, sql`tr_held.org_id`, sql`tr_held.role_key`)} tr_role
      where tr_held.org_id = ${orgId}
        and tr_held.org_user_id = ${orgUserId}
        and tr_held.content_id is not null
        and tr_held.content_type = any(tr_role.levels)
        and tr_role.team
    )
  )`;
}

export function holdsPermission(
  defaults: readonly RoleDefinition[],
  permission: Permission,
  orgId: SQL,
  orgUserId: SQL,
  contentId?: SQL,
): SQL {
  const about = PERMISSIONS[permission].about;
  const sources = ALL_PERMISSIONS.filter((source) => withImplied([source]).has(permission));
  const held = (among: readonly Permission[]) => sql`(
    hp_role.key = ${OWNER_ROLE_KEY}
    or (
      hp_role.key <> ${MEMBER_ROLE_KEY}
      and exists (
        select 1
        from unnest(${textArray(among)}, ${textArray(among.map((source) => PERMISSIONS[source].about))})
          as hp_source(permission, about)
        where coalesce(
            (hp_role.chosen ->> hp_source.permission)::boolean,
            hp_source.permission = any(hp_role.base_permissions)
          )
          and ('org' = any(hp_role.levels) or hp_source.about = any(hp_role.levels))
      )
    )
  )`;
  const onOrg = sql`(hp_held.content_id is null and 'org' = any(hp_role.levels) and ${held(sources)})`;
  const onItem =
    contentId === undefined || about === "org"
      ? sql`false`
      : sql`(
          hp_held.content_id = ${contentId}
          and hp_held.content_type = ${about}
          and hp_held.content_type = any(hp_role.levels)
          and ${held(sources.filter((source) => PERMISSIONS[source].about === about))}
        )`;
  return sql`exists (
    select 1
    from role_assignments hp_held
    join org_users hp_person
      on hp_person.org_id = hp_held.org_id
      and hp_person.id = hp_held.org_user_id
      and hp_person.status = 'active'
    cross join lateral ${resolvedRole(defaults, sql`hp_held.org_id`, sql`hp_held.role_key`)} hp_role
    where hp_held.org_id = ${orgId}
      and hp_held.org_user_id = ${orgUserId}
      and (${onOrg} or ${onItem})
  )`;
}

export function roleGrantsOnly(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  roleKey: SQL,
  held: readonly Permission[],
): SQL {
  return sql`not exists (
    select 1
    from ${resolvedRole(defaults, orgId, roleKey)} go_role
    cross join unnest(
      ${textArray(ALL_PERMISSIONS)},
      ${textArray(ALL_PERMISSIONS.map((permission) => PERMISSIONS[permission].about))}
    ) as go_permission(key, about)
    where go_role.key <> ${MEMBER_ROLE_KEY}
      and (
        go_role.key = ${OWNER_ROLE_KEY}
        or (
          coalesce(
            (go_role.chosen ->> go_permission.key)::boolean,
            go_permission.key = any(go_role.base_permissions)
          )
          and ('org' = any(go_role.levels) or go_permission.about = any(go_role.levels))
        )
      )
      and not (go_permission.key = any(${textArray(held)}))
  )`;
}

export interface PersonBadgeRecord {
  id: string;
  status: OrgUserStatus;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  headline: string | null;
  bio: string | null;
  image_asset_id: string | null;
  team: boolean;
  role_name: string | null;
}

export function personBadge(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
  contentId: SQL,
): SQL {
  return sql`(
    select pb_one.* from ${personBadges(defaults, orgId, orgUserId, contentId)} pb_one
    limit 1
  )`;
}

interface PersonParts {
  columns?: SQL;
  joins?: SQL;
}

function personOf(orgId: SQL, orgUserId: SQL, { columns, joins }: PersonParts = {}): SQL {
  return sql`(
    select pb_person.id, pb_person.status,
      ${profileColumns(sql`pb_person`, sql`pb_user`, sql`pb_profile`, sql`pb_shown`, sql`pb_invite`)}
      ${columns ? sql`, ${columns}` : sql``}
    from org_users pb_person
    join users pb_user on pb_user.id = pb_person.user_id
    left join user_profiles pb_profile on pb_profile.user_id = pb_user.id
    ${platformAccountShown(sql`pb_person`, sql`pb_shown`)}
    left join lateral (
      select pb_invited.first_name, pb_invited.last_name
      from invites pb_invited
      where pb_invited.org_id = pb_person.org_id
        and lower(pb_invited.email) = lower(pb_user.email)
      order by (pb_invited.status = 'pending') desc, pb_invited.created_at desc, pb_invited.id desc
      limit 1
    ) pb_invite on true
    ${joins ?? sql``}
    where pb_person.org_id = ${orgId} and pb_person.id = ${orgUserId}
  )`;
}

export function personName(orgId: SQL, orgUserId: SQL): SQL {
  return sql`(
    select pb_one.id, pb_one.display_name, pb_one.image_asset_id
    from ${personOf(orgId, orgUserId)} pb_one
    limit 1
  )`;
}

export function personBadges(
  defaults: readonly RoleDefinition[],
  orgId: SQL,
  orgUserId: SQL,
  contentId: SQL,
): SQL {
  const onItem = sql`pb_held.place = 'item' and pb_held.content_type = any(pb_role.levels)`;
  const onOrg = sql`pb_held.place = 'org' and 'org' = any(pb_role.levels)`;
  const asMember = sql`pb_held.place = 'member'`;
  const teamWhere = (held: SQL) => sql`bool_or(pb_role.team) filter (where ${held})`;
  const nameWhere = (held: SQL) => sql`max(pb_role.name) filter (where ${held})`;
  return personOf(orgId, orgUserId, {
    columns: sql`(${contentId}::text is not null and pb_roles.team) as team,
      case when ${contentId}::text is not null and pb_roles.team then pb_roles.name end as role_name`,
    joins: sql`cross join lateral (
      select
        coalesce(${teamWhere(onItem)}, false)
          or coalesce(${teamWhere(onOrg)}, ${teamWhere(asMember)}, false) as team,
        coalesce(${nameWhere(onItem)}, ${nameWhere(onOrg)}, ${nameWhere(asMember)}, 'Member') as name
      from (
        select case when pb_given.content_id is null then 'org' else 'item' end as place,
          pb_given.role_key, pb_given.content_type
        from role_assignments pb_given
        where pb_given.org_id = pb_person.org_id
          and pb_given.org_user_id = pb_person.id
          and (pb_given.content_id is null or pb_given.content_id = ${contentId})
        union all
        select 'member', ${MEMBER_ROLE_KEY}, null
      ) pb_held
      cross join lateral ${resolvedRole(defaults, sql`pb_person.org_id`, sql`pb_held.role_key`)} pb_role
    ) pb_roles`,
  });
}
