"use client";

import type { ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";
import { Search, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api/http";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { type DataTableState } from "./use-data-table";
import { FacetedFilter, type FacetOption } from "./faceted-filter";
import { ViewOptions } from "./view-options";
import { Pagination } from "./pagination";
import { pastLastPage } from "./page-bounds";
import {
  EmptyState,
  TableError,
  TableForbidden,
  TableNoMatches,
  TablePastEnd,
  TableSkeleton,
} from "./states";

// Type the custom `meta.align` used by right-aligned columns so consumers get
// `meta: { align: "right" }` checked and the render sites need no cast.
declare module "@tanstack/react-table" {
  // Type param names must match the base declaration for interface merging, so
  // they can't be `_`-prefixed to satisfy no-unused-vars — disable it here.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    align?: "right";
  }
}

export interface FacetConfig {
  columnId: string;
  title: string;
  options: FacetOption[];
}

export interface DataTableProps<TData> {
  columns: ColumnDef<TData, unknown>[];
  rows: TData[] | undefined;
  total: number;
  state: DataTableState;
  isLoading: boolean;
  isFetching?: boolean;
  isError: boolean;
  error?: unknown;
  refetch: () => void;
  getRowId: (row: TData) => string;
  searchPlaceholder?: string;
  searchable?: boolean;
  facets?: FacetConfig[];
  /** Right-aligned toolbar slot — e.g. a "New course" primary button. */
  toolbarActions?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  emptyIcon?: ReactNode;
  onRowClick?: (row: TData) => void;
}

export function isFiltered(state: DataTableState): boolean {
  return state.search.length > 0 || state.columnFilters.length > 0;
}

/** True when the list has nothing in it at all — not just nothing matching a search. */
export function isBlank(total: number, state: DataTableState): boolean {
  return total === 0 && !isFiltered(state);
}

/**
 * The single data-table for every list in the app. Server-side sort, search,
 * faceted filter, pagination, and column visibility — with loading, empty,
 * error (retry) and forbidden (403) states all handled here so pages don't
 * repeat them.
 */
export function DataTable<TData>({
  columns,
  rows,
  total,
  state,
  isLoading,
  isFetching,
  isError,
  error,
  refetch,
  getRowId,
  searchPlaceholder = "Search…",
  searchable = true,
  facets = [],
  toolbarActions,
  emptyTitle = "Nothing here yet",
  emptyDescription,
  emptyAction,
  emptyIcon,
  onRowClick,
}: DataTableProps<TData>) {
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: rows ?? [],
    columns,
    getRowId,
    state: {
      sorting: state.sorting,
      columnFilters: state.columnFilters,
      columnVisibility: state.columnVisibility,
    },
    onSortingChange: state.setSorting,
    onColumnFiltersChange: state.setColumnFilters,
    onColumnVisibilityChange: state.setColumnVisibility,
    manualPagination: true,
    manualSorting: true,
    manualFiltering: true,
    enableMultiSort: true,
    getCoreRowModel: getCoreRowModel(),
  });

  const isForbidden = isError && error instanceof ApiError && error.status === 403;
  const colCount = table.getVisibleLeafColumns().length;
  const filtered = isFiltered(state);
  const hasRows = (rows?.length ?? 0) > 0;
  const lastPage = pastLastPage(total, state.page, state.pageSize);
  const ready = !isLoading && !isError;
  const resetFilters = () => {
    state.setSearch("");
    state.setColumnFilters([]);
  };

  if (ready && !hasRows && isBlank(total, state)) {
    return (
      <EmptyState
        icon={emptyIcon}
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          {searchable ? (
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-4" />
              <Input
                value={state.search}
                onChange={(e) => state.setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label="Search"
                name="search"
                className="border-transparent bg-surface-2/70 pl-9 hover:bg-surface-2 focus-visible:bg-surface"
              />
              {state.search && (
                <button
                  type="button"
                  onClick={() => state.setSearch("")}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded text-ink-4 hover:text-ink"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          ) : null}
          {facets.map((f) => {
            const column = table.getColumn(f.columnId);
            if (!column) return null;
            return (
              <FacetedFilter key={f.columnId} column={column} title={f.title} options={f.options} />
            );
          })}
          {filtered && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              Reset
              <X />
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <ViewOptions table={table} />
          {toolbarActions}
        </div>
      </div>

      {ready && !hasRows && lastPage !== null ? (
        <TablePastEnd lastPage={lastPage} onGoToPage={state.setPage} />
      ) : ready && !hasRows ? (
        <TableNoMatches onReset={resetFilters} />
      ) : (
        <div className="relative -mx-4 -my-2 overflow-x-auto sm:-mx-6 lg:-mx-8">
          <div className="inline-block min-w-full px-4 py-2 align-middle sm:px-6 lg:px-8">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id}>
                    {hg.headers.map((header) => (
                      <th
                        key={header.id}
                        scope="col"
                        style={{ width: header.getSize() !== 150 ? header.getSize() : undefined }}
                        className={cn(
                          "h-10 border-b border-line/70 px-3 text-left text-[0.8125rem] font-medium whitespace-nowrap text-ink-3",
                          header.column.columnDef.meta?.align === "right" && "text-right",
                        )}
                      >
                        {header.isPlaceholder
                          ? null
                          : flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>

              {isLoading ? (
                <TableSkeleton columns={colCount} />
              ) : isForbidden ? (
                <TableForbidden colSpan={colCount} />
              ) : isError ? (
                <TableError colSpan={colCount} onRetry={refetch} />
              ) : (
                <tbody className={cn(isFetching && "opacity-60")}>
                  <tr aria-hidden="true">
                    <td colSpan={colCount} className="h-2 p-0" />
                  </tr>
                  {table.getRowModel().rows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                      className={cn("group", onRowClick && "cursor-pointer")}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className={cn(
                            "px-3 py-3 align-middle text-ink-2 first:rounded-l-lg last:rounded-r-lg",
                            onRowClick && "group-hover:bg-hover",
                            cell.column.columnDef.meta?.align === "right" && "text-right",
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>
        </div>
      )}

      {ready && hasRows && (
        <Pagination
          page={state.page}
          pageSize={state.pageSize}
          total={total}
          onPageChange={state.setPage}
          onPageSizeChange={state.setPageSize}
          isFetching={isFetching}
        />
      )}
    </div>
  );
}
