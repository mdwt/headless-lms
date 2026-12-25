import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AppAt, CallerLookup } from "@headless-lms/core/organizations";
import { assignmentsJson, rolesJson, toActorFacts, type FactsRow } from "./roles.js";

type CallerRow = FactsRow & {
  org_id: string | null;
  user_id: string | null;
  at: AppAt | null;
};

export async function callerFacts(
  db: NodePgDatabase,
  authOrgId: string,
  authUserId: string,
  domain: string | null,
): Promise<CallerLookup> {
  const result = await db.execute<CallerRow>(sql`
      select o.id as org_id, u.id as user_id, ou.id as org_user_id, ou.status,
        ${assignmentsJson(sql`o.id`, sql`ou.id`)} as assignments,
        ${rolesJson(sql`o.id`)} as roles,
        case when a.id is not null then json_build_object(
          'app', json_build_object(
            'orgId', a.org_id,
            'id', a.id,
            'name', a.name,
            'slug', a.slug,
            'domain', a.domain,
            'courses', a.courses,
            'community', a.community),
          'organization', json_build_object(
            'id', ao.id,
            'externalId', ao.external_id,
            'name', ao.name,
            'slug', ao.slug))
        end as at
      from (
        select ${authOrgId}::text as auth_org_id, ${authUserId}::text as auth_user_id,
          ${domain}::text as domain
      ) asked
      left join organizations o on o.external_id = asked.auth_org_id
      left join users u on u.external_id = asked.auth_user_id
      left join org_users ou on ou.org_id = o.id and ou.user_id = u.id
      left join apps a on a.domain = asked.domain
      left join organizations ao on ao.id = a.org_id
    `);
  const row = result.rows[0];
  return {
    caller: row?.org_id
      ? { orgId: row.org_id, userId: row.user_id, orgUser: toActorFacts(row) }
      : null,
    at: row?.at ?? null,
  };
}
