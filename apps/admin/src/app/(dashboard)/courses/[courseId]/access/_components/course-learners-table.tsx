"use client";

import { Suspense, useMemo, useOptimistic } from "react";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";

import { ProgressCell } from "@/app/(dashboard)/students/_components/progress-meter";
import { ColumnHeader } from "@/components/data-table/column-header";
import { DataTable } from "@/components/data-table/data-table";
import { useDataTable, type DataTableState } from "@/components/data-table/use-data-table";
import { EntitlementRowActions } from "@/components/entitlement-row-actions";
import { GrantAccessButton } from "@/components/grant-access-button";
import { EntitlementStatusBadge } from "@/components/status-badge";
import { NameAvatar } from "@/components/ui/avatar";
import {
  useEntitlementActions,
  type EntitlementActionTarget,
} from "@/components/use-entitlement-actions";
import { formatDate, formatNumber, personLines, relativeTime } from "@/lib/format";
import type { CourseLearner, LearnerCounts, ListParams } from "@/lib/api/types";
import { cn } from "@/lib/utils";

function asTarget(learner: CourseLearner): EntitlementActionTarget {
  return {
    id: learner.id,
    orgUserId: learner.id,
    contentId: learner.contentId,
    bundleId: learner.bundleId,
    expiresAt: learner.expiresAt,
  };
}

function learnerColumns(
  onRevoke: (learner: CourseLearner) => void,
  onReinstate: (learner: CourseLearner) => void,
): ColumnDef<CourseLearner, unknown>[] {
  return [
    {
      id: "name",
      accessorFn: (learner) => personLines(learner, "Learner").name,
      header: ({ column }) => <ColumnHeader column={column} title="Learner" />,
      enableHiding: false,
      cell: ({ row }) => {
        const learner = row.original;
        const person = personLines(learner, "Learner");
        return (
          <div className="flex min-w-0 items-center gap-3">
            <NameAvatar name={person.name} image={learner.image} className="size-8" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate font-medium text-ink">{person.name}</span>
              {person.email ? <span className="truncate text-ink-4">{person.email}</span> : null}
            </div>
          </div>
        );
      },
    },
    {
      id: "status",
      header: "Access",
      enableSorting: false,
      cell: ({ row }) => <EntitlementStatusBadge status={row.original.status} />,
    },
    {
      id: "progress",
      accessorFn: (learner) => learner.progress,
      header: ({ column }) => <ColumnHeader column={column} title="Progress" align="right" />,
      cell: ({ row }) => <ProgressCell value={row.original.progress} />,
      meta: { align: "right" },
    },
    {
      id: "lastActivityAt",
      accessorFn: (learner) => learner.lastActivityAt,
      header: ({ column }) => <ColumnHeader column={column} title="Last active" />,
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-ink-3">
          {row.original.lastActivityAt ? relativeTime(row.original.lastActivityAt) : "—"}
        </span>
      ),
    },
    {
      id: "grantedAt",
      accessorFn: (learner) => learner.grantedAt,
      header: ({ column }) => <ColumnHeader column={column} title="Granted" />,
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-ink-3">{relativeTime(row.original.grantedAt)}</span>
      ),
    },
    {
      id: "expiresAt",
      header: "Expires",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-ink-3">
          {row.original.expiresAt ? formatDate(row.original.expiresAt) : "—"}
        </span>
      ),
    },
    {
      id: "actions",
      header: () => null,
      enableSorting: false,
      enableHiding: false,
      meta: { align: "right" },
      cell: ({ row }) => (
        <EntitlementRowActions
          status={row.original.status}
          onRevoke={() => onRevoke(row.original)}
          onReinstate={() => onReinstate(row.original)}
        />
      ),
    },
  ];
}

function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const STATUS_TABS: { value: keyof LearnerCounts | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "expired", label: "Expired" },
  { value: "revoked", label: "Revoked" },
];

function StatusTabs({ state, counts }: { state: DataTableState; counts: LearnerCounts }) {
  const current =
    (state.columnFilters.find((f) => f.id === "status")?.value as string[])?.[0] ?? "";
  const all = counts.active + counts.expired + counts.revoked;
  return (
    <div className="inline-flex w-fit items-center rounded-md border border-line p-0.5">
      {STATUS_TABS.map((tab) => (
        <button
          key={tab.value || "all"}
          type="button"
          aria-pressed={current === tab.value}
          onClick={() =>
            state.setColumnFilters(tab.value ? [{ id: "status", value: [tab.value] }] : [])
          }
          className={cn(
            "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors",
            current === tab.value ? "bg-surface-2 text-ink" : "text-ink-3 hover:text-ink",
          )}
        >
          {tab.label}
          <span className="text-ink-4 tabular-nums">
            {formatNumber(tab.value ? counts[tab.value] : all)}
          </span>
        </button>
      ))}
    </div>
  );
}

function CourseLearnersTableInner({
  courseId,
  draft,
  rows,
  total,
  counts,
  params,
  canGrant,
}: {
  courseId: string;
  draft: boolean;
  rows: CourseLearner[];
  total: number;
  counts: LearnerCounts;
  params: ListParams;
  canGrant: boolean;
}) {
  const router = useRouter();
  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  const [optimisticRows, applyOptimistic] = useOptimistic(
    rows,
    (state: CourseLearner[], patch: { id: string; status: CourseLearner["status"] }) =>
      state.map((l) => (l.id === patch.id ? { ...l, status: patch.status } : l)),
  );
  const { isPending, onRevoke, onReinstate, revokeDialog } = useEntitlementActions(applyOptimistic);
  const memoColumns = useMemo(
    () =>
      learnerColumns(
        (learner) =>
          onRevoke(
            asTarget(learner),
            `This revokes the grant that gives ${personLines(learner, "this learner").name} ${
              learner.bundleId
                ? "the bundle holding this course, so they lose everything else in that bundle too"
                : "this course"
            }. They keep the course if another grant also opens it. You can reinstate it later.`,
          ),
        (learner) => onReinstate(asTarget(learner)),
      ).filter((c) => canGrant || c.id !== "actions"),
    [onRevoke, onReinstate, canGrant],
  );

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-pretty text-ink-3">
          Everyone granted this course, on its own or in a bundle, and how far they are.
        </p>
        {canGrant && (
          <GrantAccessButton
            contentId={courseId}
            contentNoun="course"
            draft={draft}
            variant="secondary"
          />
        )}
      </div>
      <StatusTabs state={table} counts={counts} />
      <DataTable<CourseLearner>
        columns={memoColumns}
        rows={optimisticRows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={!sameParams(table.params, params) || isPending}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(l) => l.id}
        searchPlaceholder="Search by name or email…"
        emptyTitle="No learners yet"
        emptyDescription="Students granted this course, on its own or in a bundle, appear here."
      />
      {revokeDialog}
    </section>
  );
}

export function CourseLearnersTable(props: {
  courseId: string;
  draft: boolean;
  rows: CourseLearner[];
  total: number;
  counts: LearnerCounts;
  params: ListParams;
  canGrant: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <CourseLearnersTableInner {...props} />
    </Suspense>
  );
}
