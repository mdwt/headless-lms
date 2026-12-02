"use client";

import type { ColumnDef } from "@tanstack/react-table";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { ColumnHeader } from "@/components/data-table/column-header";
import { RowActions } from "@/components/data-table/row-actions";
import { RunStatusBadge } from "@/components/status-badge";
import type { AutomationRun, AutomationTriggerInfo } from "@/lib/api/types";
import { formatDate, relativeTime } from "@/lib/format";

export function runColumns(
  triggerInfo: Map<string, AutomationTriggerInfo>,
  onRerun: ((run: AutomationRun) => void) | null,
): ColumnDef<AutomationRun, unknown>[] {
  return [
    {
      id: "event",
      header: () => <span>Trigger</span>,
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => {
        const run = row.original;
        return (
          <div className="flex min-w-0 max-w-[22rem] flex-col">
            <span className="truncate font-medium text-ink">
              {triggerInfo.get(run.trigger)?.label ?? run.trigger}
            </span>
            <span className="truncate font-mono text-xs text-ink-4">{run.eventId}</span>
          </div>
        );
      },
    },
    {
      accessorKey: "status",
      header: ({ column }) => <ColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <RunStatusBadge status={row.original.status} />,
    },
    {
      accessorKey: "startedAt",
      header: ({ column }) => <ColumnHeader column={column} title="Started" />,
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-ink-2" title={formatDate(row.original.startedAt)}>
          {relativeTime(row.original.startedAt)}
        </span>
      ),
    },
    {
      id: "error",
      header: () => <span>Error</span>,
      enableSorting: false,
      cell: ({ row }) => {
        const error = row.original.actionResults.find((r) => r.status === "failed")?.error;
        return error ? (
          <span className="line-clamp-2 max-w-[20rem] text-sm text-ink-3" title={error}>
            {error}
          </span>
        ) : (
          <span className="text-ink-4">—</span>
        );
      },
    },
    ...(onRerun
      ? [
          {
            id: "actions",
            header: () => null,
            enableSorting: false,
            enableHiding: false,
            meta: { align: "right" as const },
            cell: ({ row }: { row: { original: AutomationRun } }) => (
              <div className="flex justify-end">
                <RowActions>
                  <DropdownMenuItem
                    onSelect={() => onRerun(row.original)}
                    disabled={row.original.status === "running"}
                  >
                    Rerun
                  </DropdownMenuItem>
                </RowActions>
              </div>
            ),
          },
        ]
      : []),
  ];
}
