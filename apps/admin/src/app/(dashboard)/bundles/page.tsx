import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { BundlesTable } from "./bundles-table";

// Bundles list page: reads URL params, fetches server-side, renders the table.
export default async function BundlesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("bundles:read");
  const sp = await searchParams;
  const params = parseListParams(sp, {
    pageSize: 20,
    initialSort: [{ id: "updatedAt", desc: true }],
  });

  const { rows, total } = await serverApi.listBundles(params);

  return <BundlesTable rows={rows} total={total} params={params} />;
}
