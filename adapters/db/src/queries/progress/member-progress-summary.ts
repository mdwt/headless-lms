import { sql } from "drizzle-orm";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { MemberProgressSummary } from "@headless-lms/core/types";
import { opensByGrant } from "../content/catalog.js";
import type { QueryDb } from "../db.js";
import { courseProgressOf, courseProgressStates } from "./sql.js";

type SummaryRecord = {
  total: number;
  not_started: number;
  in_progress: number;
  completed: number;
};

export async function getMemberProgressSummary(
  db: QueryDb,
  scope: QueryScope,
): Promise<MemberProgressSummary> {
  const orgId = sql`${scope.orgId}`;
  const states = courseProgressStates(sql`mine`);
  const result = await db.execute<SummaryRecord>(sql`
    select count(*)::int as total,
      (count(*) filter (where ${states.not_started}))::int as not_started,
      (count(*) filter (where ${states.in_progress}))::int as in_progress,
      (count(*) filter (where ${states.completed}))::int as completed
    from courses c
    cross join lateral ${courseProgressOf(orgId, sql`${scope.viewerId}`, sql`c.id`)} mine
    where c.org_id = ${orgId} and ${opensByGrant(scope, sql`c`)}
  `);
  const [row] = result.rows;
  return {
    total: row?.total ?? 0,
    notStarted: row?.not_started ?? 0,
    inProgress: row?.in_progress ?? 0,
    completed: row?.completed ?? 0,
  };
}
