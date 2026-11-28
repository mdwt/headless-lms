import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { AppsTable } from "./apps-table";

export default async function AppsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("organizations:read");
  const sp = await searchParams;
  const params = parseListParams(sp, {
    pageSize: 10,
    initialSort: [{ id: "name", desc: false }],
  });

  const { rows, total } = await serverApi.listApps(params);
  const apps =
    total <= rows.length
      ? rows
      : (await serverApi.listApps({ page: 1, pageSize: Math.min(total, 100) })).rows;

  return <AppsTable rows={rows} total={total} params={params} apps={apps} />;
}
