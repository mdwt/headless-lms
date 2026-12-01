import { sql } from "drizzle-orm";
import type { QueryScope } from "@headless-lms/core/shared/queries";
import type { NotificationCategoryLists } from "@headless-lms/core/shared/notification-categories";
import type { NotificationCategoryListInUse } from "@headless-lms/core/types";
import type { QueryDb } from "../db.js";

export async function getOrgNotificationCategories(
  db: QueryDb,
  lists: NotificationCategoryLists,
  scope: QueryScope,
): Promise<NotificationCategoryListInUse> {
  const result = await db.execute<{ categories: unknown }>(sql`
    select s.value -> 'notificationCategories' as categories
    from settings s
    where s.org_id = ${scope.orgId}
      and s.namespace = 'organizations'
      and s.scope_id = ${scope.orgId}
  `);
  return lists.inUse("org", result.rows[0]?.categories ?? null);
}
