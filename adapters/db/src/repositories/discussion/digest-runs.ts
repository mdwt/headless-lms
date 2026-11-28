import { sql } from "drizzle-orm";
import type { DbExecutor } from "../../client.js";
import type { DigestRun, Logger } from "@headless-lms/core/types";
import { digestRuns } from "../../schema/discussion.js";

export async function listDigestRuns(db: DbExecutor): Promise<DigestRun[]> {
  return db.select().from(digestRuns);
}

export async function advanceDigestRun(
  db: DbExecutor,
  logger: Logger,
  orgId: string,
  communityId: string,
  dueAt: Date,
): Promise<boolean> {
  const rows = await db
    .insert(digestRuns)
    .values({ orgId, communityId, lastDueAt: dueAt })
    .onConflictDoUpdate({
      target: [digestRuns.orgId, digestRuns.communityId],
      set: { lastDueAt: sql`excluded.last_due_at` },
      setWhere: sql`${digestRuns.lastDueAt} < excluded.last_due_at`,
    })
    .returning({ orgId: digestRuns.orgId });
  logger.debug("digest run advanced", { orgId, communityId, moved: rows.length > 0 });
  return rows.length > 0;
}
