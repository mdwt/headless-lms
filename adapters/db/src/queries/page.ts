import { sql, type SQL } from "drizzle-orm";
import type { Page } from "@headless-lms/core/types";

export interface PageRequest {
  page: number;
  pageSize: number;
}

export function pageBounds(request: PageRequest): SQL {
  return sql`limit ${request.pageSize} offset ${(request.page - 1) * request.pageSize}`;
}

export type Counted = {
  total: number;
  position: number | null;
};

export function toPage<Row extends Counted, Item>(
  rows: Row[],
  request: PageRequest,
  toItem: (row: Row) => Item,
): Page<Item> {
  const [first] = rows;
  return {
    rows: first && first.position !== null ? rows.map(toItem) : [],
    total: first?.total ?? 0,
    page: request.page,
    pageSize: request.pageSize,
  };
}
