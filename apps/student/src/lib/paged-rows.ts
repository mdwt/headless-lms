export interface RowsPage<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PagedRows<T> {
  rows: T[];
  nextPage: number | null;
}

function nextPageOf(page: RowsPage<unknown>): number | null {
  return page.rows.length > 0 && page.page * page.pageSize < page.total ? page.page + 1 : null;
}

export function firstRows<T>(page: RowsPage<T>): PagedRows<T> {
  return { rows: page.rows, nextPage: nextPageOf(page) };
}

export function appendRows<T extends { id: string }>(
  state: PagedRows<T>,
  page: RowsPage<T>,
): PagedRows<T> {
  const seen = new Set(state.rows.map((row) => row.id));
  return {
    rows: [...state.rows, ...page.rows.filter((row) => !seen.has(row.id))],
    nextPage: nextPageOf(page),
  };
}
