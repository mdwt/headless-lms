import { serverApi } from "@/lib/api/server";
import { requireAuth } from "@/lib/auth/server-session";
import { parseListParams } from "@/lib/table/parse-list-params";

import { ConnectedAppsView } from "./connected-apps-view";

const PAGE_SIZE = 20;

export default async function ConnectedAppsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = parseListParams(await searchParams, { pageSize: PAGE_SIZE });
  const dataPromise = serverApi.listConnectedApps(params);
  await requireAuth(dataPromise);
  const apps = await dataPromise;

  return <ConnectedAppsView apps={apps.rows} total={apps.total} pageSize={PAGE_SIZE} />;
}
