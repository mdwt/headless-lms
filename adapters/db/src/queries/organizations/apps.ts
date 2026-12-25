import { sql } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { AppDetail, AppListItem } from "@headless-lms/core/types";
import type { QueryDb } from "../db.js";

type AppRecord = {
  id: string;
  name: string;
  slug: string;
  domain: string;
  courses: boolean;
  community: boolean;
};

export async function listApps(db: QueryDb, scope: QueryScope): Promise<AppListItem[]> {
  const result = await db.execute<AppRecord>(sql`
    select a.id, a.name, a.slug, a.domain, a.courses, a.community
    from apps a
    where a.org_id = ${scope.orgId}
    order by a.courses desc, a.id asc
  `);
  return result.rows.map(toApp);
}

export async function getOrgApp(
  db: QueryDb,
  appId: string,
  scope: QueryScope,
): Promise<AppDetail> {
  const result = await db.execute<AppRecord>(sql`
    select a.id, a.name, a.slug, a.domain, a.courses, a.community
    from apps a
    where a.org_id = ${scope.orgId} and a.id = ${appId}
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("App", appId);
  }
  return toApp(row);
}

function toApp(row: AppRecord): AppListItem {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    domain: row.domain,
    courses: row.courses,
    community: row.community,
  };
}
