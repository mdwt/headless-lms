import { sql, type SQL } from "drizzle-orm";
import type { NotificationFilter } from "@headless-lms/core/types";

export interface NotificationColumns {
  communityId: SQL;
  category: SQL;
  reasons: SQL;
  type: SQL;
  readAt: SQL;
}

function textArray(values: readonly string[]): SQL {
  return sql`${sql.param(values)}::text[]`;
}

export function notificationFilter(
  columns: NotificationColumns,
  filter: NotificationFilter,
): SQL[] {
  const conditions: SQL[] = [];
  if (filter.scope === "org") {
    conditions.push(sql`${columns.communityId} is null`);
  }
  if (filter.scope === "community") {
    conditions.push(sql`${columns.communityId} is not null`);
  }
  if (filter.communityId !== undefined) {
    conditions.push(
      filter.includeOrg
        ? sql`(${columns.communityId} = ${filter.communityId} or ${columns.communityId} is null)`
        : sql`${columns.communityId} = ${filter.communityId}`,
    );
  }
  if (filter.category && filter.category.length > 0) {
    conditions.push(sql`${columns.category} = any(${textArray(filter.category)})`);
  }
  if (filter.reason && filter.reason.length > 0) {
    conditions.push(sql`${columns.reasons} && ${textArray(filter.reason)}`);
  }
  if (filter.type && filter.type.length > 0) {
    conditions.push(sql`${columns.type} = any(${textArray(filter.type)})`);
  }
  if (filter.unread === true) {
    conditions.push(sql`${columns.readAt} is null`);
  }
  return conditions;
}
