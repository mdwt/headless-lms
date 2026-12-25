"use client";

import { useState, useTransition } from "react";
import Link from "@/components/ui/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { toast } from "sonner";

import { CourseStatusBadge } from "@/components/status-badge";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { UNREACHABLE } from "@/lib/api/refusal";
import { usePermissions } from "@/lib/auth/permissions-context";
import type { Download, DownloadDetail } from "@/lib/api/types";
import { formatBytes, formatNumber, relativeTime } from "@/lib/format";

import { deleteDownloadAndRedirectAction, setDownloadPublishedAction } from "../../actions";
import { DownloadTabsNav } from "./download-tabs-nav";

// Download header (title, status, stats), the publish/delete actions, and the
// tab nav. Rendered by the download layout above every tab. Unlike the course
// header, publish/delete live here directly instead of a separate
// `*-header-actions` file — this task's shell doesn't need the extra split.
export function DownloadHeader({ download }: { download: DownloadDetail }) {
  const permissions = usePermissions();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  function onTogglePublish() {
    const next: Download["status"] = download.status === "published" ? "draft" : "published";
    startTransition(async () => {
      try {
        const refusal = await setDownloadPublishedAction(download.id, next);
        if (refusal) {
          toast.error("Couldn't update status", { description: refusal.refused });
          router.refresh();
          return;
        }
        toast.success(next === "published" ? "Download published" : "Moved to draft");
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't update status", { description: UNREACHABLE });
        router.refresh();
      }
    });
  }

  function onDelete() {
    startTransition(async () => {
      try {
        // Redirects from inside the action — the client never re-renders this
        // (now-deleted) route, so there's no client-side push here.
        const refusal = await deleteDownloadAndRedirectAction(download.id);
        if (refusal) {
          toast.error("Couldn't delete download", { description: refusal.refused });
          setConfirmingDelete(false);
        }
      } catch (e) {
        unstable_rethrow(e);
        toast.error("Couldn't delete download", { description: UNREACHABLE });
        setConfirmingDelete(false);
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/downloads"
        className="inline-flex w-fit items-center gap-1 rounded-md text-sm text-ink-3 pointer-coarse:-my-3 pointer-coarse:py-3 outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <ChevronLeft className="size-4" />
        Downloads
      </Link>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-semibold tracking-tight text-ink text-balance">
            {download.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-ink-3">
            <CourseStatusBadge status={download.status} />
            <Dot />
            <span className="tabular-nums">{formatNumber(download.fileCount)} files</span>
            <Dot />
            <span className="tabular-nums">{formatBytes(download.totalSize)}</span>
            <Dot />
            <span className="tabular-nums">{formatNumber(download.accessCount)} entitled</span>
            <Dot />
            <span>Updated {relativeTime(download.updatedAt)}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {permissions.has("downloads:write", download.id) && (
            <Button variant="primary" onClick={onTogglePublish} disabled={isPending}>
              {download.status === "published" ? "Unpublish" : "Publish"}
            </Button>
          )}
          {permissions.has("downloads:delete", download.id) && (
            <Button
              variant="destructive"
              onClick={() => setConfirmingDelete(true)}
              disabled={isPending}
            >
              Delete
            </Button>
          )}
        </div>
      </div>

      <DownloadTabsNav downloadId={download.id} />

      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title="Delete download?"
        description={
          <>
            This permanently deletes <span className="font-medium text-ink">{download.title}</span>.
            Everyone with access to it, directly or through a bundle, loses it. Its files stay in
            the media library. This can&apos;t be undone.
          </>
        }
        confirmLabel="Delete download"
        destructive
        pending={isPending}
        onConfirm={onDelete}
      />
    </div>
  );
}

function Dot() {
  return (
    <span aria-hidden className="text-ink-4">
      ·
    </span>
  );
}
