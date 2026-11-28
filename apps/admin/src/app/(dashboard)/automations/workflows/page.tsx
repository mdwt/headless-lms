import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { parseListParams } from "@/lib/table/parse-list-params";

import { AutomationsTable } from "./automations-table";

export default async function WorkflowsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params = parseListParams(sp, {
    pageSize: 10,
    initialSort: [{ id: "name", desc: false }],
  });

  await requirePermission("automations:read");

  const dataPromise = Promise.all([
    serverApi.listAutomations("workflow", params),
    serverApi.automationTriggers(),
  ]);
  const [{ rows, total }, triggers] = await dataPromise;

  return <AutomationsTable rows={rows} total={total} params={params} triggers={triggers} />;
}
