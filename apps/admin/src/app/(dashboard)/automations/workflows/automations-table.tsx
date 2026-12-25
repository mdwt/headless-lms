"use client";

import { Suspense, useCallback, useMemo, useOptimistic, useState, useTransition } from "react";
import Link from "@/components/ui/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import { usePermissions } from "@/lib/auth/permissions-context";
import type { Automation, AutomationTriggerInfo, ListParams } from "@/lib/api/types";

import { automationColumns } from "./automations-columns";
import { deleteAutomationAction, updateAutomationAction } from "./actions";

/** Deep-equal on the small, JSON-safe `ListParams` shape (both sides built by
 *  the same `parseListParams`, so key order is stable). */
function sameParams(a: ListParams, b: ListParams): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Workflows table (client): rows come in as props; edits go through server actions.
function AutomationsTableInner({
  rows,
  total,
  params,
  triggers,
}: {
  rows: Automation[];
  total: number;
  params: ListParams;
  triggers: AutomationTriggerInfo[];
}) {
  const router = useRouter();
  const permissions = usePermissions();
  const canWrite = permissions.has("automations:write");
  const canDelete = permissions.has("automations:delete");

  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });

  // Navigation in flight: URL is ahead of the rows the server rendered.
  const isStale = !sameParams(table.params, params);

  // Optimistic enabled flips. Base resets to `rows` whenever the RSC re-renders,
  // so the optimistic value is discarded once the real (revalidated) row lands.
  const [optimisticRows, applyOptimistic] = useOptimistic(
    rows,
    (state: Automation[], patch: { id: string; enabled: boolean }) =>
      state.map((a) => (a.id === patch.id ? { ...a, enabled: patch.enabled } : a)),
  );

  const [isPending, startTransition] = useTransition();
  const [deleteTarget, setDeleteTarget] = useState<Automation | null>(null);

  const onToggleEnabled = useCallback(
    (a: Automation, enabled: boolean) => {
      startTransition(async () => {
        applyOptimistic({ id: a.id, enabled });
        try {
          const saved = await updateAutomationAction(a.id, { enabled });
          if (isRefusal(saved)) {
            toast.error("Couldn't update workflow", { description: saved.refused });
            return;
          }
          toast.success(enabled ? "Workflow enabled" : "Workflow disabled");
        } catch (e) {
          unstable_rethrow(e);
          toast.error("Couldn't update workflow", { description: UNREACHABLE });
        }
      });
    },
    [applyOptimistic],
  );

  const onEdit = useCallback(
    (a: Automation) => router.push(`/automations/workflows/${a.id}`),
    [router],
  );

  const onDelete = useCallback((a: Automation) => setDeleteTarget(a), []);

  const confirmDelete = useCallback(() => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    startTransition(async () => {
      try {
        const refusal = await deleteAutomationAction(target.id);
        if (refusal) {
          toast.error("Couldn't delete workflow", { description: refusal.refused });
          return;
        }
        toast.success("Workflow deleted");
        setDeleteTarget(null);
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't delete workflow", { description: UNREACHABLE });
      }
    });
  }, [deleteTarget]);

  const triggerInfo = useMemo(() => new Map(triggers.map((t) => [t.type, t])), [triggers]);

  const columns = useMemo(
    () =>
      automationColumns(triggerInfo, onToggleEnabled, onEdit, onDelete, {
        write: canWrite,
        delete: canDelete,
      }),
    [triggerInfo, onToggleEnabled, onEdit, onDelete, canWrite, canDelete],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Workflows"
        subtitle="React to events — when something happens, run a series of actions."
      />

      <DataTable<Automation>
        columns={columns}
        rows={optimisticRows}
        total={total}
        state={table}
        isLoading={false}
        isFetching={isStale || isPending}
        isError={false}
        refetch={() => router.refresh()}
        getRowId={(r) => r.id}
        onRowClick={onEdit}
        searchPlaceholder="Search workflows…"
        facets={[
          {
            columnId: "enabled",
            title: "Enabled",
            options: [
              { label: "Enabled", value: "true" },
              { label: "Disabled", value: "false" },
            ],
          },
          {
            columnId: "trigger",
            title: "Trigger",
            options: triggers.map((t) => ({ label: t.label, value: t.type })),
          },
        ]}
        toolbarActions={
          canWrite ? (
            <Button variant="primary" size="sm" asChild>
              <Link href="/automations/workflows/new">New workflow</Link>
            </Button>
          ) : undefined
        }
        emptyTitle="No workflows yet"
        emptyDescription="Create a workflow to react to events — like emailing a student when they complete a course."
        emptyAction={
          canWrite ? (
            <Button variant="primary" asChild>
              <Link href="/automations/workflows/new">New workflow</Link>
            </Button>
          ) : undefined
        }
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete workflow?"
        description={
          deleteTarget
            ? `"${deleteTarget.name}" will stop running and its configuration will be removed. Past run history is kept for auditing.`
            : ""
        }
        confirmLabel="Delete workflow"
        destructive
        pending={isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export function AutomationsTable(props: {
  rows: Automation[];
  total: number;
  params: ListParams;
  triggers: AutomationTriggerInfo[];
}) {
  // `useDataTable` reads `useSearchParams()`, which requires a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <AutomationsTableInner {...props} />
    </Suspense>
  );
}
