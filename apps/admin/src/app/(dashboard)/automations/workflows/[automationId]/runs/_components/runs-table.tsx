"use client";

import { Suspense, useCallback, useMemo, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { toast } from "sonner";

import { DataTable } from "@/components/data-table/data-table";
import { useDataTable } from "@/components/data-table/use-data-table";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { AutomationRun, AutomationTriggerInfo, ListParams } from "@/lib/api/types";

import { rerunWorkflowRunAction } from "../../../actions";
import { runColumns } from "./run-columns";

function RunsTableInner({
  automationId,
  rows,
  total,
  params,
  triggers,
  canRerun,
}: {
  automationId: string;
  rows: AutomationRun[];
  total: number;
  params: ListParams;
  triggers: AutomationTriggerInfo[];
  canRerun: boolean;
}) {
  const router = useRouter();
  const table = useDataTable({ pageSize: params.pageSize, initialSort: params.sort });
  const isStale = JSON.stringify(table.params) !== JSON.stringify(params);
  const [isPending, startTransition] = useTransition();

  const onRerun = useCallback(
    (run: AutomationRun) => {
      startTransition(async () => {
        try {
          const rerun = await rerunWorkflowRunAction(automationId, run.id);
          if (isRefusal(rerun)) {
            toast.error("Couldn't rerun", { description: rerun.refused });
            return;
          }
          toast.success("Run started again");
          router.refresh();
        } catch (e) {
          unstable_rethrow(e);
          toast.error("Couldn't rerun", { description: UNREACHABLE });
        }
      });
    },
    [automationId, router],
  );

  const triggerInfo = useMemo(() => new Map(triggers.map((t) => [t.type, t])), [triggers]);
  const columns = useMemo(
    () => runColumns(triggerInfo, canRerun ? onRerun : null),
    [triggerInfo, canRerun, onRerun],
  );

  return (
    <DataTable<AutomationRun>
      columns={columns}
      rows={rows}
      total={total}
      state={table}
      isLoading={false}
      isFetching={isStale || isPending}
      isError={false}
      refetch={() => router.refresh()}
      getRowId={(r) => r.id}
      searchable={false}
      facets={[
        {
          columnId: "status",
          title: "Status",
          options: [
            { label: "Completed", value: "completed" },
            { label: "Failed", value: "failed" },
            { label: "Running", value: "running" },
          ],
        },
      ]}
      emptyTitle="No runs yet"
      emptyDescription="Runs show up here each time a trigger of this workflow fires."
    />
  );
}

export function RunsTable(props: {
  automationId: string;
  rows: AutomationRun[];
  total: number;
  params: ListParams;
  triggers: AutomationTriggerInfo[];
  canRerun: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <RunsTableInner {...props} />
    </Suspense>
  );
}
