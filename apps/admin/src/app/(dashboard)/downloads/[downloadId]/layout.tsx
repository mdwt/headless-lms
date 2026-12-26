import type { ReactNode } from "react";
import { requirePermission } from "@/lib/auth/server-permissions";
import { foundById } from "@/lib/api/found";
import { serverApi } from "@/lib/api/server";

import { DownloadHeader } from "./_components/download-header";

// Shared shell for a single download: back link, header, and the tab nav. Each
// tab is its own route segment (assets / details / access) rendered as
// `children`. Gated on `downloads:read` on the download.
export default async function DownloadLayout({
  params,
  children,
}: {
  params: Promise<{ downloadId: string }>;
  children: ReactNode;
}) {
  const { downloadId } = await params;

  await requirePermission("downloads:read", downloadId);
  const download = await foundById(serverApi.getDownload(downloadId));

  return (
    <div className="flex flex-col gap-8">
      <DownloadHeader download={download} />
      {children}
    </div>
  );
}
