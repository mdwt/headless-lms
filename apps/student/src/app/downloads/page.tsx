import { Inbox } from "lucide-react";

import { requireAuth } from "@/lib/auth/server-session";
import { memberApi } from "@/lib/api/server";
import { DOWNLOADS_PAGE_SIZE } from "@/lib/downloads";
import { DownloadCollection } from "@/components/downloads/download-collection";

export default async function DownloadsPage() {
  const downloadsPromise = memberApi.listDownloads({ pageSize: DOWNLOADS_PAGE_SIZE });
  await requireAuth(downloadsPromise);
  const downloads = await downloadsPromise;

  return (
    <div className="mx-auto max-w-[1180px] px-7 pb-[70px] pt-[30px]">
      <h1 className="mb-6 text-[28px] font-semibold tracking-[-0.01em]">Downloads</h1>

      {downloads.rows.length === 0 ? (
        <div className="mx-auto max-w-[560px] px-7 py-[90px] text-center">
          <div className="mx-auto mb-6 grid size-16 place-items-center rounded-[18px] border border-line bg-surface text-ink-faintest">
            <Inbox className="size-7" strokeWidth={1.5} />
          </div>
          <h2 className="mb-3 text-[21px] font-semibold tracking-[-0.01em]">No downloads yet</h2>
          <p className="text-[14.5px] leading-[1.6] text-ink-2">
            You aren&apos;t entitled to any downloads right now.
          </p>
        </div>
      ) : (
        <DownloadCollection first={downloads} />
      )}
    </div>
  );
}
