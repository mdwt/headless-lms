export const ORDERED_PAGE_SIZE = 100;

export interface OrderedPage<T> {
  rows: T[];
  page: number;
  more: boolean;
}

export function orderedPage<T>(found: {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}): OrderedPage<T> {
  return {
    rows: found.rows,
    page: found.page,
    more: found.rows.length > 0 && found.page * found.pageSize < found.total,
  };
}

export function everyRow<T>(rows: T[]): OrderedPage<T> {
  return { rows, page: Math.max(1, Math.ceil(rows.length / ORDERED_PAGE_SIZE)), more: false };
}

export function appendPage<T>(
  loaded: OrderedPage<T>,
  next: OrderedPage<T>,
  key: (row: T) => string,
): OrderedPage<T> {
  const shown = new Set(loaded.rows.map(key));
  return {
    rows: [...loaded.rows, ...next.rows.filter((row) => !shown.has(key(row)))],
    page: next.page,
    more: next.more,
  };
}
