import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";

import { ApiKeysView } from "./api-keys-view";

const PAGE_SIZE = 20;

export default async function ApiKeysPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { permissions } = await requirePermission("api_keys:read");
  const canCreate = permissions.has("api_keys:write");
  const params = parseListParams(await searchParams, { pageSize: PAGE_SIZE });
  const [keys, roles] = await Promise.all([
    serverApi.listApiKeys(params),
    canCreate ? serverApi.listApiKeyRoles().then((page) => page.rows) : Promise.resolve([]),
  ]);

  return (
    <ApiKeysView
      keys={keys.rows}
      total={keys.total}
      pageSize={PAGE_SIZE}
      roles={roles}
      canCreate={canCreate}
      canRevoke={permissions.has("api_keys:delete")}
    />
  );
}
