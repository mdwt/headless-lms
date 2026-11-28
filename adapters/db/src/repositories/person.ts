import { sql, type SQL } from "drizzle-orm";
import type { OrgUserProfile } from "@headless-lms/core/types";
import { userProfiles, users } from "../schema/identity.js";
import { user } from "../schema/better-auth.js";
import { invites } from "../schema/organizations.js";
import { containsPattern } from "./contains.js";
import type { DbExecutor } from "../client.js";

export interface OrgUserRef {
  orgId: SQL;
  id: SQL;
  userId: SQL;
  status: SQL;
}

export function orgUserRef(alias: string): OrgUserRef {
  const at = (column: string) => sql`${sql.identifier(alias)}.${sql.identifier(column)}`;
  return { orgId: at("org_id"), id: at("id"), userId: at("user_id"), status: at("status") };
}

export function personJoin(orgId: string, ou: OrgUserRef): SQL {
  return sql`join ${users} person_user on person_user.id = ${ou.userId}
    left join ${userProfiles} person_profile on person_profile.user_id = person_user.id
    left join ${user} person_auth on person_auth.id = person_user.external_id
    left join (
      select distinct on (lower(invite.email)) lower(invite.email) as email_key, invite.email,
        invite.status, invite.role, invite.created_at
      from ${invites} invite
      where invite.org_id = ${orgId}
      order by lower(invite.email), (invite.status = 'pending') desc, invite.created_at desc,
        invite.id desc
    ) person_invite
      on ${ou.status} = 'invited' and person_invite.email_key = lower(person_user.email)`;
}

function whenActive(ou: OrgUserRef, value: SQL): SQL {
  return sql`case when ${ou.status} = 'active' then ${value} end`;
}

export function personColumns(ou: OrgUserRef): SQL {
  return sql`${ou.status} as person_status,
    ${whenActive(ou, sql`person_user.first_name`)} as person_first_name,
    ${whenActive(ou, sql`person_user.last_name`)} as person_last_name,
    case when ${ou.status} = 'active' then person_user.email
      when ${ou.status} = 'invited' then person_invite.email end as person_email,
    ${whenActive(ou, sql`person_auth.image`)} as person_image,
    ${whenActive(ou, sql`person_profile.display_name`)} as person_display_name,
    ${whenActive(ou, sql`person_profile.headline`)} as person_headline,
    ${whenActive(ou, sql`person_profile.bio`)} as person_bio,
    ${whenActive(ou, sql`person_profile.image_asset_org_id`)} as person_image_asset_org_id,
    ${whenActive(ou, sql`person_profile.image_asset_id`)} as person_image_asset_id,
    ${whenActive(
      ou,
      sql`coalesce(nullif(trim(person_profile.display_name), ''),
        nullif(trim(concat_ws(' ', person_user.first_name, person_user.last_name)), ''))`,
    )} as person_shown_name`;
}

export interface PersonRow {
  person_status: OrgUserProfile["status"];
  person_first_name: string | null;
  person_last_name: string | null;
  person_email: string | null;
  person_image: string | null;
  person_display_name: string | null;
  person_headline: string | null;
  person_bio: string | null;
  person_image_asset_org_id: string | null;
  person_image_asset_id: string | null;
  person_shown_name: string | null;
}

export function profileFrom(id: string, row: PersonRow): OrgUserProfile {
  return {
    id,
    status: row.person_status,
    firstName: row.person_first_name,
    lastName: row.person_last_name,
    email: row.person_email,
    image: row.person_image,
    displayName: row.person_display_name,
    headline: row.person_headline,
    bio: row.person_bio,
    imageAssetOrgId: row.person_image_asset_org_id,
    imageAssetId: row.person_image_asset_id,
  };
}

export type PersonSearch = "admin" | "names" | "shownName";

export function personSearch(search: string | undefined, by: PersonSearch): SQL | undefined {
  const term = search?.trim();
  if (!term) {
    return undefined;
  }
  const like = (column: SQL) => sql`${column} ilike ${containsPattern(term)} escape '\\'`;
  const first = sql`listed.person_first_name`;
  const last = sql`listed.person_last_name`;
  switch (by) {
    case "names":
      return sql`(${like(first)} or ${like(last)})`;
    case "shownName":
      return like(sql`listed.person_shown_name`);
    default:
      return sql`(${like(first)} or ${like(last)} or ${like(sql`listed.person_email`)}
        or ${like(sql`listed.person_display_name`)} or ${like(sql`concat_ws(' ', ${first}, ${last})`)})`;
  }
}

export type PersonSortKey = "name" | "email" | "shownName";

export function personOrder(key: PersonSortKey, direction: "asc" | "desc", id: SQL): SQL {
  const way = direction === "desc" ? sql`desc` : sql`asc`;
  const invited = sql`listed.person_status = 'invited'`;
  const inviteKey = sql`case when ${invited} then listed.person_email end ${way} nulls last`;
  switch (key) {
    case "email":
      return sql`${invited}, listed.person_email ${way} nulls last, ${id} ${way}`;
    case "shownName":
      return sql`${invited}, listed.person_shown_name ${way} nulls last, ${inviteKey}, ${id} ${way}`;
    default:
      return sql`${invited}, listed.person_first_name ${way} nulls last,
        listed.person_last_name ${way} nulls last, ${inviteKey}, ${id} ${way}`;
  }
}

export interface ListPage<R> {
  rows: R[];
  total: number;
  head: Record<string, unknown>;
}

export async function listPage<R>(
  db: DbExecutor,
  query: {
    listed: SQL;
    where?: SQL | undefined;
    order: SQL;
    page: number;
    pageSize: number;
    head?: SQL;
    extra?: SQL;
    with?: SQL;
  },
): Promise<ListPage<R>> {
  const offset = (query.page - 1) * query.pageSize;
  const result = await db.execute<Record<string, unknown>>(sql`
    with ${query.with ? sql`${query.with}, ` : sql``}listed as materialized (
      select * from (${query.listed}) listed
      ${query.where ? sql`where ${query.where}` : sql``}
    )
    select counted.total${query.head ? sql`, ${query.head}` : sql``}, paged.*
      ${query.extra ? sql`, ${query.extra}` : sql``}
    from (select count(*)::int as total from listed) counted
    left join lateral (
      select listed.*, row_number() over (order by ${query.order}) as list_position
      from listed
      order by ${query.order}
      limit ${query.pageSize} offset ${offset}
    ) paged on true
    order by paged.list_position
  `);
  const rows = result.rows;
  const first = rows[0] ?? {};
  return {
    rows: rows.filter((row) => row.list_position !== null) as R[],
    total: Number(first.total ?? 0),
    head: first,
  };
}
