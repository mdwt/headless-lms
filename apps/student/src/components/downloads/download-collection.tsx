"use client";

import { useState } from "react";
import Link from "next/link";
import { Download as DownloadIcon } from "lucide-react";
import { Content } from "@headless-lms/sdk";

import { ensureClientSdk } from "@/lib/api/client-sdk";
import type { Download, DownloadsPage } from "@/lib/api/types";
import { DOWNLOADS_PAGE_SIZE } from "@/lib/downloads";
import { Button } from "@/components/ui/button";

function DownloadCard({ download }: { download: Download }) {
  return (
    <Link
      href={`/downloads/${download.id}`}
      className="flex flex-col overflow-hidden rounded-card border border-line bg-surface transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-[3px] hover:border-line-hover hover:shadow-[0_12px_30px_-18px_rgba(20,20,18,0.28)] dark:hover:shadow-none"
    >
      {download.thumbnailUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={download.thumbnailUrl} alt="" className="h-[150px] w-full object-cover" />
      ) : (
        <div className="grid h-[150px] w-full place-items-center bg-surface-warm-2 text-ink-faintest">
          <DownloadIcon className="size-8" strokeWidth={1.5} />
        </div>
      )}
      <div className="flex flex-1 flex-col px-[17px] pt-4 pb-[18px]">
        <div className="mb-1 text-[13px] text-ink-3">{download.category}</div>
        <h3 className="mb-1.5 text-[18.5px] font-semibold leading-[1.2] tracking-[-0.005em]">
          {download.title}
        </h3>
        <p className="mb-4 line-clamp-2 text-[13.5px] leading-[1.5] text-ink-2">
          {download.description}
        </p>
        <div className="mt-auto text-[12.5px] text-ink-3">
          {download.fileCount} {download.fileCount === 1 ? "file" : "files"}
        </div>
      </div>
    </Link>
  );
}

export function DownloadCollection({ first }: { first: DownloadsPage }) {
  const [rows, setRows] = useState<Download[]>(first.rows);
  const [page, setPage] = useState(first.page);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const more = rows.length < first.total;

  const loadMore = async () => {
    ensureClientSdk();
    setLoading(true);
    setFailed(false);
    try {
      const next = await Content.listMemberDownloads({
        page: page + 1,
        pageSize: DOWNLOADS_PAGE_SIZE,
      });
      const seen = new Set(rows.map((row) => row.id));
      setRows([...rows, ...next.rows.filter((row) => !seen.has(row.id))]);
      setPage(next.page);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-[18px] min-[900px]:grid-cols-2 min-[1080px]:grid-cols-3">
        {rows.map((download) => (
          <DownloadCard key={download.id} download={download} />
        ))}
      </div>
      {more && (
        <div className="flex flex-col items-center gap-2">
          <Button
            variant="ghostOutline"
            size="pillSm"
            onClick={() => void loadMore()}
            disabled={loading}
          >
            {loading ? "Loading…" : "Show more downloads"}
          </Button>
          {failed && <p className="text-[13px] text-ink-3">Couldn&apos;t load more downloads.</p>}
        </div>
      )}
    </div>
  );
}
