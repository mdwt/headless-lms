import { sql } from "drizzle-orm";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { OrganizationDetail } from "@headless-lms/core/types";
import type { QueryDb } from "../db.js";
import { toDate } from "../../sql/values.js";

type OrganizationRecord = {
  id: string;
  name: string;
  slug: string;
  created_at: Date | string;
};

export async function getOrganization(db: QueryDb, scope: QueryScope): Promise<OrganizationDetail> {
  const result = await db.execute<OrganizationRecord>(sql`
    select o.id, o.name, o.slug, o.created_at
    from organizations o
    where o.id = ${scope.orgId}
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Organization", scope.orgId);
  }
  return { id: row.id, name: row.name, slug: row.slug, createdAt: toDate(row.created_at) };
}
