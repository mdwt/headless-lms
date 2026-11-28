import { sql, type SQL } from "drizzle-orm";

export function contentTitleOf(orgId: SQL, contentId: SQL): SQL<string> {
  return sql<string>`coalesce(
    (select t.title from courses t where t.org_id = ${orgId} and t.id = ${contentId}),
    (select t.title from downloads t where t.org_id = ${orgId} and t.id = ${contentId}),
    (select t.title from communities t where t.org_id = ${orgId} and t.id = ${contentId}),
    (select t.title from events t where t.org_id = ${orgId} and t.id = ${contentId})
  )`;
}
