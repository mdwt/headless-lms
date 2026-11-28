import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { parseListParams } from "@/lib/table/parse-list-params";

import { WebhooksTable } from "./webhooks-table";

export default async function WebhooksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const params = parseListParams(sp, {
    pageSize: 10,
    initialSort: [{ id: "url", desc: false }],
  });

  await requirePermission("automations:read");

  const dataPromise = Promise.all([serverApi.listWebhooks(params), serverApi.automationTriggers()]);
  const [{ rows, total }, triggers] = await dataPromise;

  return <WebhooksTable rows={rows} total={total} params={params} triggers={triggers} />;
}
