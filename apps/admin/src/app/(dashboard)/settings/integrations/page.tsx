import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { parseListParams } from "@/lib/table/parse-list-params";

import { IntegrationsView } from "./integrations-view";

const PAGE_SIZE = 20;

export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("integrations:read");
  const [available, sp] = await Promise.all([serverApi.listAvailableIntegrations(), searchParams]);
  const params = parseListParams(sp, { pageSize: PAGE_SIZE });
  const start = (params.page - 1) * params.pageSize;
  const shown = available.slice(start, start + params.pageSize);
  const connections =
    shown.length > 0
      ? (await serverApi.listConnections(shown.map((integration) => integration.id))).rows
      : [];

  const rows = shown.map((integration) => ({
    integration,
    connection: connections.find((c) => c.integrationId === integration.id) ?? null,
  }));

  return <IntegrationsView rows={rows} total={available.length} pageSize={params.pageSize} />;
}
