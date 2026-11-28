"use client";

import { Suspense } from "react";

import { Pagination } from "./pagination";
import { useDataTable } from "./use-data-table";

function UrlPaginationInner({ pageSize, total }: { pageSize: number; total: number }) {
  const table = useDataTable({ pageSize });
  return (
    <Pagination
      page={table.page}
      pageSize={table.pageSize}
      total={total}
      onPageChange={table.setPage}
      onPageSizeChange={table.setPageSize}
    />
  );
}

export function UrlPagination(props: { pageSize: number; total: number }) {
  return (
    <Suspense fallback={null}>
      <UrlPaginationInner {...props} />
    </Suspense>
  );
}
