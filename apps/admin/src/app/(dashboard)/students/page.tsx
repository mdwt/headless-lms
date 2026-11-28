import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { GIVABLE_ORG_ROLES } from "@/lib/org-roles";
import { parseListParams } from "@/lib/table/parse-list-params";

import { StudentsTable } from "./students-table";

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { permissions } = await requirePermission("people:read");
  const sp = await searchParams;
  const params = parseListParams(sp, {
    pageSize: 10,
    initialSort: [{ id: "lastActivityAt", desc: true }],
  });

  const [{ rows, total }, roles] = await Promise.all([
    serverApi.listStudents(params),
    permissions.has("roles:read")
      ? serverApi.listRoles(GIVABLE_ORG_ROLES).then((page) => page.rows)
      : Promise.resolve([]),
  ]);

  return <StudentsTable rows={rows} total={total} params={params} roles={roles} />;
}
