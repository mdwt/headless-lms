import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { RolesView } from "./roles-view";

const PAGE_SIZE = 20;

export default async function RolesSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { permissions } = await requirePermission("roles:read");
  const params = parseListParams(await searchParams, { pageSize: PAGE_SIZE });
  const [roles, catalogue] = await Promise.all([
    serverApi.listRoles({ page: params.page, pageSize: params.pageSize }),
    serverApi.permissionList(),
  ]);

  return (
    <RolesView
      roles={roles.rows}
      total={roles.total}
      pageSize={PAGE_SIZE}
      catalogue={catalogue}
      canRename={permissions.has("roles:write")}
    />
  );
}
