import { sql, type SQL } from "drizzle-orm";
import type { Page } from "@headless-lms/core/types";

export interface PageRequest {
  page: number;
  pageSize: number;
}

export function pageBounds(request: PageRequest): SQL {
  return sql`limit ${request.pageSize} offset ${(request.page - 1) * request.pageSize}`;
}

/**
 * The columns every paged statement returns beside the row: `total` counts
 * the matched rows, `position` is the row's ordinal on the page. A statement
 * that matched nothing still returns one row, with `position` null and the
 * total and the other counted figures filled in; `toPage` reads that row as an
 * empty page.
 */
export type Counted = {
  total: number;
  position: number | null;
};

export interface PagedSelect {
  /** The CTE holding the matched rows, aliased `m` while they are ordered and counted. */
  from: SQL;
  /** What `paged` carries from each matched row; `m.id` unless given. */
  key?: SQL;
  /** The full order, ending on a column that is unique among the matched rows. */
  orderBy: SQL;
  request: PageRequest;
  /** Joins the ordering needs, written against `m`. */
  orderJoins?: SQL;
  /** Figures over the matched rows beside `total`, each read back as `counted.<name>`. */
  counted?: Record<string, SQL>;
  /** The row's columns, written against `paged` and the joins. */
  columns: SQL;
  /** Joins that attach the row's data to `paged`. */
  joins?: SQL;
  /** The order of the returned rows; `paged.ordinal` unless given. */
  rowOrder?: SQL;
}

/**
 * The `paged` CTE and the final select of a list statement. The caller writes
 * the CTEs that define the matched rows and ends its `with` on this fragment:
 * `with ..., matched as (...), ${pagedSelect({ from: sql\`matched\`, ... })}`.
 * One page of rows comes back in order with `total` and `position` on each,
 * or one row with `position` null when nothing matched.
 */
export function pagedSelect(spec: PagedSelect): SQL {
  const counted = Object.entries(spec.counted ?? {});
  const figures = counted.map(([name, figure]) => sql`, ${figure} as ${sql.raw(name)}`);
  const read = counted.map(([name]) => sql`counted.${sql.raw(name)}, `);
  return sql`paged as (
      select ${spec.key ?? sql`m.id`},
        (row_number() over (order by ${spec.orderBy}))::int as ordinal
      from ${spec.from} m
      ${spec.orderJoins ?? sql``}
      order by ordinal
      ${pageBounds(spec.request)}
    )
    select counted.total, ${sql.join(read, sql``)}paged.ordinal as position,
      ${spec.columns}
    from (select count(*)::int as total${sql.join(figures, sql``)} from ${spec.from}) counted
    left join paged on true
    ${spec.joins ?? sql``}
    order by ${spec.rowOrder ?? sql`paged.ordinal`}`;
}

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
