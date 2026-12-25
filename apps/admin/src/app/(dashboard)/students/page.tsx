import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { MEMBER_ROLE_KEY } from "@/lib/org-roles";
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
    initialSort: [{ id: "lastActiveAt", desc: true }],
  });

  const [{ rows, total }, roles] = await Promise.all([
    serverApi.listPeople(params, { orgRole: MEMBER_ROLE_KEY }),
    permissions.has("roles:read") ? serverApi.listRoles() : Promise.resolve([]),
  ]);

  return <StudentsTable rows={rows} total={total} params={params} roles={roles} />;
}
