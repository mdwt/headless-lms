import { sql } from "drizzle-orm";
import { CONTENT_SETTINGS_NAMESPACE } from "@headless-lms/core/content";
import { NotFoundError } from "@headless-lms/core/shared/errors";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { NotificationCategoryListInUse } from "@headless-lms/core/types";
import type { QueryDb } from "../db.js";
import type { ContentQueryPorts } from "../content.js";

export async function getCommunityNotificationCategories(
  db: QueryDb,
  ports: ContentQueryPorts,
  communityId: string,
  scope: QueryScope,
): Promise<NotificationCategoryListInUse> {
  const result = await db.execute<{ categories: unknown }>(sql`
    select s.value -> 'notificationCategories' as categories
    from communities c
    left join settings s
      on s.org_id = c.org_id and s.namespace = ${CONTENT_SETTINGS_NAMESPACE} and s.scope_id = c.id
    where c.org_id = ${scope.orgId} and c.id = ${communityId}
  `);
  const [row] = result.rows;
  if (!row) {
    throw new NotFoundError("Community", communityId);
  }
  return ports.categoryLists.inUse("community", row.categories ?? null);
}
