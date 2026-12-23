"use client";

import { useId, useState } from "react";
import { unstable_rethrow } from "next/navigation";
import {
  CircleAlert,
  Copy,
  Download,
  FileText,
  Loader2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import type { Asset, AssetStatus } from "@/lib/api/types";
import { formatBytes, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";

import { getAssetAction } from "../actions";
import { copyLink, freshLink, startDownload } from "../asset-link";
import { downloadNote, durationText, isSelectable, isVideo, pendingLabel } from "../asset-state";
import { AssetUses } from "./asset-uses";
import { OpenedPreview } from "./opened-preview";
import { PendingPreview } from "./pending-preview";

function isImage(a: Asset) {
  return a.contentType.startsWith("image/");
}

const STATUS: Record<
  Exclude<AssetStatus, "pending">,
  { label: string; variant: "success" | "warning" | "danger" | "neutral" }
> = {
  processing: { label: "Processing", variant: "warning" },
  ready: { label: "Ready", variant: "success" },
  failed: { label: "Failed", variant: "danger" },
};

function StatusBadge({ asset, wasSent }: { asset: Asset; wasSent: boolean }) {
  if (asset.status === "pending") return <Badge variant="neutral">{pendingLabel(wasSent)}</Badge>;
  const { label, variant } = STATUS[asset.status];
  const percent = asset.status === "processing" ? asset.processingPercent : null;
  return (
    <Badge variant={variant} className="tabular-nums">
      {percent === null ? label : `${label} ${percent}%`}
    </Badge>
  );
}

function emptyPreview(
  asset: Asset,
  status: Exclude<AssetStatus, "pending">,
): { icon: LucideIcon; text: string } {
  switch (status) {
    case "processing":
      return { icon: Loader2, text: "This video plays here when it is ready." };
    case "failed":
      return { icon: CircleAlert, text: "This video can't be played. Upload it again." };
    case "ready":
      return asset.url
        ? { icon: FileText, text: "No inline preview — download to view." }
        : { icon: CircleAlert, text: "This file can't be opened right now." };
  }
}

function EmptyPreview({
  asset,
  wasSent,
  onChecked,
}: {
  asset: Asset;
  wasSent: boolean;
  onChecked: (asset: Asset) => void;
}) {
  if (asset.status === "pending") {
    return (
      <PendingPreview key={asset.id} assetId={asset.id} wasSent={wasSent} onChecked={onChecked} />
    );
  }
  const { icon: Icon, text } = emptyPreview(asset, asset.status);
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-ink-3">
      <Icon
        className={cn(
          "size-8",
          asset.status === "processing" && "animate-spin",
          asset.status === "failed" && "text-danger",
        )}
      />
      <p className="text-sm text-pretty">{text}</p>
    </div>
  );
}

/** Modal preview: large media, metadata, and serve/download/delete actions. */
export function AssetPreviewDialog({
  asset,
  wasSent,
  onChecked,
  open,
  onOpenChange,
  onDelete,
}: {
  asset: Asset | null;
  wasSent: boolean;
  onChecked: (asset: Asset) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete?: (asset: Asset) => void;
}) {
  const [isDownloading, setIsDownloading] = useState(false);
  const duration = durationText(asset?.durationSeconds ?? null);
  const note = asset && downloadNote(asset);
  const noteId = useId();

  async function onCopyLink() {
    if (!asset) return;
    try {
      await copyLink(freshLink(asset.id, "url", getAssetAction));
      toast.success("Link copied", { description: "Opens only for signed-in staff." });
    } catch (err) {
      unstable_rethrow(err);
      toast.error("Couldn't copy link", { description: (err as Error).message });
    }
  }

  async function onDownload() {
    if (!asset) return;
    setIsDownloading(true);
    try {
      startDownload(await freshLink(asset.id, "downloadUrl", getAssetAction));
    } catch (err) {
      unstable_rethrow(err);
      toast.error("Couldn't download file", { description: (err as Error).message });
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="truncate">{asset?.filename ?? "Media"}</DialogTitle>
          <DialogDescription>
            {asset ? `${asset.contentType} · ${formatBytes(asset.size)}` : null}
          </DialogDescription>
        </DialogHeader>

        <div className="-mr-1 flex min-h-0 flex-col gap-5 overflow-y-auto pr-1">
          {asset && (
            <>
              <div className="grid min-h-56 place-items-center overflow-hidden rounded-lg bg-surface-2 p-2 outline-1 -outline-offset-1 outline-ink/5">
                {asset.status === "ready" && (isImage(asset) || isVideo(asset)) ? (
                  <OpenedPreview key={asset.id} asset={asset} />
                ) : (
                  <EmptyPreview asset={asset} wasSent={wasSent} onChecked={onChecked} />
                )}
              </div>

              <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2.5 text-sm">
                <dt className="text-ink-3">Status</dt>
                <dd className="flex min-w-0 flex-col gap-1">
                  <StatusBadge asset={asset} wasSent={wasSent} />
                  {asset.status === "failed" && asset.failureReason ? (
                    <p className="text-pretty break-words text-ink-2">{asset.failureReason}</p>
                  ) : null}
                </dd>
                <dt className="text-ink-3">Type</dt>
                <dd className="text-ink-2">{asset.contentType}</dd>
                <dt className="text-ink-3">Size</dt>
                <dd className="text-ink-2">{formatBytes(asset.size)}</dd>
                {duration ? (
                  <>
                    <dt className="text-ink-3">Duration</dt>
                    <dd className="text-ink-2 tabular-nums">{duration}</dd>
                  </>
                ) : null}
                <dt className="text-ink-3">Uploaded</dt>
                <dd className="text-ink-2">{formatDate(asset.createdAt)}</dd>
                <dt className="text-ink-3">Used in</dt>
                <dd className="min-w-0">
                  <AssetUses assetId={asset.id} />
                </dd>
                <dt className="text-ink-3">Asset ID</dt>
                <dd className="truncate font-mono text-xs text-ink-3">{asset.id}</dd>
              </dl>
            </>
          )}
        </div>

        <DialogFooter className="sm:items-start sm:justify-between">
          {asset && onDelete ? (
            <Button variant="destructive" size="sm" onClick={() => onDelete(asset)}>
              <Trash2 />
              Delete
            </Button>
          ) : (
            <span />
          )}
          <div className="flex flex-col gap-1.5 sm:items-end">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={onCopyLink}
                disabled={!asset || !isSelectable(asset)}
              >
                <Copy />
                Copy link
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={onDownload}
                disabled={!asset?.downloadUrl || isDownloading}
                aria-describedby={note ? noteId : undefined}
              >
                <Download />
                Download
              </Button>
            </div>
            {note && (
              <p id={noteId} className="text-sm text-pretty text-ink-3">
                {note}
              </p>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
