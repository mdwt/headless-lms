import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { GIVABLE_ORG_ROLES } from "@/lib/org-roles";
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

  const readsRoles = permissions.has("roles:read");
  const [{ rows, total }, givable] = await Promise.all([
    serverApi.listMembers(params),
    readsRoles
      ? serverApi.listRoles(GIVABLE_ORG_ROLES).then((page) => page.rows)
      : Promise.resolve([]),
  ]);

  return (
    <MembersTable
      rows={rows}
      total={total}
      params={params}
      readsRoles={readsRoles}
      givableRoles={givable}
    />
  );
}
