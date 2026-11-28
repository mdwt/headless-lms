import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { CommunitiesTable } from "./communities-table";
import { ModeratedCommunities } from "./_components/moderated-communities";

export default async function CommunitiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { permissions } = await requirePermission(["communities:read", "communities:moderate"]);

  if (!permissions.anywhere("communities:read")) {
    const params = parseListParams(await searchParams, {
      pageSize: 20,
      initialSort: [{ id: "title", desc: false }],
    });
    const { rows, total } = await serverApi.listCommunities(params);
    return <ModeratedCommunities communities={rows} total={total} pageSize={params.pageSize} />;
  }

  const params = parseListParams(await searchParams, {
    pageSize: 20,
    initialSort: [{ id: "updatedAt", desc: true }],
  });
  const { rows, total } = await serverApi.listCommunities(params);

  return <CommunitiesTable rows={rows} total={total} params={params} />;
}
