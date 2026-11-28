import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import type { RolesQuery } from "@/lib/api/types";
import { GIVABLE_ORG_ROLES, ROLE_CATALOGUE_SIZE } from "@/lib/org-roles";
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
  const rolesOf = (query: RolesQuery) =>
    readsRoles ? serverApi.listRoles(query).then((page) => page.rows) : Promise.resolve([]);
  const [{ rows, total }, roles, givable, team] = await Promise.all([
    serverApi.listMembers(params),
    rolesOf({ level: "org", pageSize: ROLE_CATALOGUE_SIZE }),
    rolesOf(GIVABLE_ORG_ROLES),
    rolesOf({ level: "org", team: "true", pageSize: ROLE_CATALOGUE_SIZE }),
  ]);

  return (
    <MembersTable
      rows={rows}
      total={total}
      params={params}
      roles={roles}
      givableRoles={givable}
      teamRoleKeys={team.map((role) => role.key)}
    />
  );
}
