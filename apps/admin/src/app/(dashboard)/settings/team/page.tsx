import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { parseListParams } from "@/lib/table/parse-list-params";

import { MembersTable } from "./members-table";

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { permissions } = await requirePermission("people:read");
  const sp = await searchParams;
  const params = parseListParams(sp, {
    pageSize: 10,
    initialSort: [{ id: "status", desc: false }],
  });

  const [{ rows, total }, roles] = await Promise.all([
    serverApi.listPeople(params, {
      team: "true",
      ...(params.filters?.roleKey?.length ? { orgRole: params.filters.roleKey.join(",") } : {}),
      ...(params.filters?.status?.length ? { status: params.filters.status.join(",") } : {}),
    }),
    permissions.has("roles:read") ? serverApi.listRoles() : Promise.resolve([]),
  ]);

  return <MembersTable rows={rows} total={total} params={params} roles={roles} />;
}
