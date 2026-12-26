import { notFound } from "next/navigation";

import { serverApi } from "@/lib/api/server";
import { requirePermission } from "@/lib/auth/server-permissions";
import { parseListParams } from "@/lib/table/parse-list-params";
import { AccessGrantsList } from "@/components/access-grants-list";
import { GrantAccessButton } from "@/components/grant-access-button";

// Access tab: the students granted access to this download (entitlements), plus
// the download-scoped grant form.
export default async function DownloadAccessTab({
  params,
  searchParams,
}: {
  params: Promise<{ downloadId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { downloadId } = await params;
  const { permissions } = await requirePermission("access:read");
  if (!permissions.has("people:read")) notFound();
  const canGrant = permissions.has("access:write") && permissions.has("people:read");
  const listParams = parseListParams(await searchParams, { pageSize: 20, initialSort: [] });

  const [page, download] = await Promise.all([
    serverApi.contentEntitlements(downloadId, listParams),
    serverApi.getDownload(downloadId),
  ]);
  const draft = download.status === "draft";

  return (
    <AccessGrantsList
      rows={page.rows}
      total={page.total}
      params={listParams}
      emptyDescription="Students granted access to this download will appear here."
      action={
        canGrant ? (
          <GrantAccessButton contentId={downloadId} contentNoun="download" draft={draft} />
        ) : undefined
      }
      emptyAction={
        canGrant ? (
          <GrantAccessButton
            contentId={downloadId}
            contentNoun="download"
            draft={draft}
            variant="secondary"
          />
        ) : undefined
      }
    />
  );
}
