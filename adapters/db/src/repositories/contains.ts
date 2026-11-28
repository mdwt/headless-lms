import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

export function containsPattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export function contains(column: SQLWrapper, search: string): SQL {
  return sql`${column} ilike ${containsPattern(search)} escape '\\'`;
}
