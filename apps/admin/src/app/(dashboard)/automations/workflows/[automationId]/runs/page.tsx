import { notFound } from "next/navigation";
import Link from "@/components/ui/link";
import { ChevronLeft } from "lucide-react";

import { EnabledBadge } from "@/components/status-badge";
import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { ApiError } from "@/lib/api/http";
import { parseListParams } from "@/lib/table/parse-list-params";

import { RunsTable } from "./_components/runs-table";

export default async function WorkflowRunsPage({
  params,
  searchParams,
}: {
  params: Promise<{ automationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ automationId }, sp] = await Promise.all([params, searchParams]);
  const listParams = parseListParams(sp, {
    pageSize: 20,
    initialSort: [{ id: "startedAt", desc: true }],
  });

  const { permissions } = await requirePermission("automations:read");

  const dataPromise = Promise.all([
    serverApi.getAutomation(automationId),
    serverApi.listAutomationRuns(automationId, listParams),
    serverApi.automationTriggers(),
  ]);
  let data: Awaited<typeof dataPromise>;
  try {
    data = await dataPromise;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  const [automation, page, triggers] = data;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-5">
        <Link
          href={`/automations/workflows/${automation.id}`}
          className="inline-flex w-fit items-center gap-1 rounded-md text-sm text-ink-3 pointer-coarse:-my-3 pointer-coarse:py-3 outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <ChevronLeft className="size-4" />
          {automation.name}
        </Link>
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-ink">Runs</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-ink-3">
            <EnabledBadge enabled={automation.enabled} />
            <p>{`${page.total} ${page.total === 1 ? "run" : "runs"}`}</p>
          </div>
        </div>
      </div>
      <RunsTable
        automationId={automation.id}
        rows={page.rows}
        total={page.total}
        params={listParams}
        triggers={triggers}
        canRerun={permissions.has("automations:write")}
      />
    </div>
  );
}
