"use client";

import { Suspense, useMemo, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { KeyRound } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";

import { DataTable } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import { EntitlementStatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { formatDate, personLines, relativeTime } from "@/lib/format";
import type { Entitlement, ListParams } from "@/lib/api/types";

const SOURCE_LABEL: Record<string, string> = {
  manual: "Manual",
  import: "Import",
  self: "Registered",
  automation: "Automation",
};

const columns: ColumnDef<Entitlement, unknown>[] = [
  {
    id: "student",
    header: "Student",
    enableSorting: false,
    enableHiding: false,
    cell: ({ row }) => {
      const person = personLines(row.original.person, "Student");
      return (
        <div className="flex flex-col">
          <span className="font-medium text-ink">{person.name}</span>
          {person.email ? <span className="text-ink-4">{person.email}</span> : null}
        </div>
      );
    },
  },
  {
    id: "status",
    header: "Status",
    enableSorting: false,
    cell: ({ row }) => <EntitlementStatusBadge status={row.original.status} />,
  },
  {
    id: "source",
    header: "Source",
    enableSorting: false,
    cell: ({ row }) => (
      <Badge variant="outline">{SOURCE_LABEL[row.original.source] ?? row.original.source}</Badge>
    ),
  },
  {
    id: "grantedAt",
    header: "Granted",
    enableSorting: false,
    cell: ({ row }) => <span className="text-ink-3">{relativeTime(row.original.grantedAt)}</span>,
  },
  {
    id: "expiresAt",
    header: "Expires",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="text-ink-3">
        {row.original.expiresAt ? formatDate(row.original.expiresAt) : "—"}
      </span>
    ),
  },
];

function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The students granted access to one content item (course or download), a page
 * at a time. Entitlements are generic over content type, so this list is shared
 * between every content type's Access tab. `action`/`emptyAction` are the slots
 * a page uses to offer granting in place; without them the list is read-only.
 */
function AccessGrantsListInner({
  rows,
  total,
  params,
  emptyDescription,
  action,
  emptyAction,
}: {
  rows: Entitlement[];
  total: number;
  params: ListParams;
  emptyDescription: string;
  action?: ReactNode;
  emptyAction?: ReactNode;
}) {
  const router = useRouter();
  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  const memoColumns = useMemo(() => columns, []);

  return (
    <section className="flex flex-col gap-5">
      {action && total > 0 ? <div className="flex justify-end">{action}</div> : null}
      <DataTable<Entitlement>
        columns={memoColumns}
        rows={rows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={!sameParams(table.params, params)}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(g) => g.id}
        searchPlaceholder="Search by name or email…"
        emptyIcon={<KeyRound className="size-5" />}
        emptyTitle="No one has access yet"
        emptyDescription={emptyDescription}
        emptyAction={emptyAction}
      />
    </section>
  );
}

export function AccessGrantsList(props: {
  rows: Entitlement[];
  total: number;
  params: ListParams;
  emptyDescription: string;
  action?: ReactNode;
  emptyAction?: ReactNode;
}) {
  return (
    <Suspense fallback={null}>
      <AccessGrantsListInner {...props} />
    </Suspense>
  );
}
