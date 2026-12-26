"use client";

import type { ReactNode } from "react";
import { CircleAlert, Copy, FileText, Film, ImageIcon, Loader2, Trash2 } from "lucide-react";

import type { Asset } from "@/lib/api/types";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { isPickable, isVideo, showsFrame, statusText } from "../asset-state";

function isImage(a: Asset) {
  return a.contentType.startsWith("image/");
}

function kindMeta(a: Asset): { label: string; icon: ReactNode } {
  if (isImage(a)) return { label: "Image", icon: <ImageIcon /> };
  if (isVideo(a)) return { label: "Video", icon: <Film /> };
  return { label: "File", icon: <FileText /> };
}

/**
 * A single tile in the media grid: thumbnail, name, meta, and hover actions.
 *
 * Two modes. In the library (the default) the tile opens a preview and carries
 * copy/delete hover actions. Passing `onSelect` switches it to picker mode: the
 * tile *chooses* the asset and the destructive actions are omitted — a picker
 * has no business deleting what the author is browsing.
 */
export function AssetCard({
  asset,
  wasSent,
  onPreview,
  onCopyLink,
  onDelete,
  onSelect,
  takesProcessing,
}: {
  asset: Asset;
  wasSent?: boolean;
  onPreview?: (asset: Asset) => void;
  onCopyLink?: (asset: Asset) => void;
  onDelete?: (asset: Asset) => void;
  onSelect?: (asset: Asset) => void;
  takesProcessing?: boolean;
}) {
  const selecting = !!onSelect;
  const url = asset.url;

  const meta = kindMeta(asset);
  const selectable = isPickable(asset, takesProcessing);
  const status = statusText(asset, wasSent);
  const failed = asset.status === "failed";

  return (
    <div className="group relative flex flex-col">
      <button
        type="button"
        onClick={() => (onSelect ?? onPreview)?.(asset)}
        disabled={selecting && !selectable}
        className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-surface-2 outline-1 -outline-offset-1 outline-ink/5 transition-colors enabled:hover:outline-ink/10 focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50"
        aria-label={`${selecting ? "Select" : "Preview"} ${asset.filename}`}
      >
        {asset.status === "processing" ? (
          <span className="absolute inset-0 grid place-items-center text-ink-4">
            <Loader2 className="size-5 animate-spin" />
          </span>
        ) : failed ? (
          <span className="absolute inset-0 grid place-items-center text-danger">
            <CircleAlert className="size-5" />
          </span>
        ) : isImage(asset) && url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="size-full object-cover" />
        ) : showsFrame(asset) && url ? (
          <video src={url} preload="metadata" muted className="size-full object-cover" />
        ) : isImage(asset) && asset.status === "ready" ? (
          <span className="skeleton absolute inset-0" />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-ink-4">
            <span className="[&>svg]:size-7">{meta.icon}</span>
          </span>
        )}

        {/* hover scrim + actions */}
        <span
          className={cn(
            "pointer-events-none absolute inset-0 bg-ink/0 transition-colors",
            (selectable || !selecting) && "group-hover:bg-ink/10",
          )}
        />
      </button>

      {/* floating actions */}
      {!selecting && (onCopyLink || onDelete) && (
        <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
          {onCopyLink && (
            <CardAction label="Copy link" onClick={() => onCopyLink(asset)} disabled={!selectable}>
              <Copy />
            </CardAction>
          )}
          {onDelete && (
            <CardAction label="Delete" variant="danger" onClick={() => onDelete(asset)}>
              <Trash2 />
            </CardAction>
          )}
        </div>
      )}

      <div className="mt-2 flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <p className="truncate text-sm font-medium text-ink" title={asset.filename}>
            {asset.filename}
          </p>
          <p
            className={cn(
              "text-xs tabular-nums",
              failed ? "line-clamp-2 text-danger" : status ? "text-ink-3" : "text-ink-4",
            )}
            title={failed ? (status ?? undefined) : undefined}
          >
            {status ?? formatBytes(asset.size)}
          </p>
        </div>
        <Badge variant="neutral" className="shrink-0 pl-1.5 [&>svg]:text-ink-4">
          {meta.icon}
          {meta.label}
        </Badge>
      </div>
    </div>
  );
}

function CardAction({
  label,
  onClick,
  disabled,
  variant = "default",
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  variant?: "default" | "danger";
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className={cn(
            "grid size-7 place-items-center rounded-md bg-surface/90 text-ink-2 shadow-sm ring-1 ring-ink/5 backdrop-blur transition-colors outline-none",
            "hover:bg-surface focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-40",
            "[&>svg]:size-3.5",
            variant === "danger" && "hover:text-danger",
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
