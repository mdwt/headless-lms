import { notFound } from "next/navigation";

import { requirePermission } from "@/lib/auth/server-permissions";
import { serverApi } from "@/lib/api/server";
import { parseListParams } from "@/lib/table/parse-list-params";

import { EntitlementsTable } from "./entitlements-table";

// Entitlements list page: reads URL params and fetches the page server-side.
export default async function EntitlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { permissions } = await requirePermission("access:read");
  if (!permissions.has("people:read")) notFound();
  const canGrant = permissions.has("access:write") && permissions.has("people:read");
  const sp = await searchParams;
  const params = parseListParams(sp, {
    pageSize: 10,
    initialSort: [{ id: "grantedAt", desc: true }],
  });

  const { rows, total } = await serverApi.listEntitlements(params);

  return <EntitlementsTable rows={rows} total={total} params={params} canGrant={canGrant} />;
}
