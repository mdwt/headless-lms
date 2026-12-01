import { sql } from "drizzle-orm";
import type { NotificationTexts } from "@headless-lms/core/automations";
import type { OrgRoleSet } from "@headless-lms/core/organizations";
import { opensSpace } from "../access.js";
import type { QueryDb } from "../db.js";
import { personBadge, textArray } from "../organizations/sql.js";

type NameRecord = { id: string; name: string };

export class DrizzleNotificationTexts implements NotificationTexts {
  constructor(
    private readonly db: QueryDb,
    private readonly roles: OrgRoleSet,
  ) {}

  async displayNames(orgId: string, orgUserIds: string[]): Promise<Record<string, string>> {
    if (orgUserIds.length === 0) {
      return {};
    }
    const badge = personBadge(this.roles.defaults, sql`${orgId}`, sql`asked.id`, sql`null`);
    const result = await this.db.execute<NameRecord>(sql`
      select person.id, person.display_name as name
      from unnest(${textArray(orgUserIds)}) as asked(id)
      join lateral ${badge} person on true
      where person.display_name is not null
    `);
    return Object.fromEntries(result.rows.map((row) => [row.id, row.name]));
  }

  async spaceNames(orgId: string, spaceIds: string[]): Promise<Record<string, string>> {
    if (spaceIds.length === 0) {
      return {};
    }
    const result = await this.db.execute<NameRecord>(sql`
      select s.id, s.name
      from spaces s
      where s.org_id = ${orgId} and s.id = any(${textArray(spaceIds)})
    `);
    return Object.fromEntries(result.rows.map((row) => [row.id, row.name]));
  }

  async openSpaceNames(orgId: string, orgUserId: string, communityId: string): Promise<string[]> {
    const org = sql`${orgId}`;
    const result = await this.db.execute<{ name: string }>(sql`
      select s.name
      from spaces s
      join org_users person
        on person.org_id = s.org_id and person.id = ${orgUserId} and person.status = 'active'
      where s.org_id = ${orgId}
        and s.community_id = ${communityId}
        and ${opensSpace(this.roles.defaults, org, sql`${orgUserId}`, sql`s.id`)}
      order by s.seq
    `);
    return result.rows.map((row) => row.name);
  }
}
