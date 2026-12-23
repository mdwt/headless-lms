"use client";

import { CheckCircle2, Clock, CloudOff, Loader2, X } from "lucide-react";

import { useIsOnline } from "@/lib/use-is-online";
import { cn } from "@/lib/utils";

import type { UploadItem } from "../library-session";
import { isPaused, uploadText } from "../upload-text";

export function UploadTray({
  uploads,
  onDismiss,
}: {
  uploads: UploadItem[];
  onDismiss: (id: string) => void;
}) {
  const isOnline = useIsOnline();
  if (uploads.length === 0) return null;
  const uploading = uploads.filter((u) => u.status === "uploading").length;
  const processing = uploads.filter((u) => u.status === "processing").length;
  return (
    <section
      aria-label="Uploads"
      className="fixed right-4 bottom-4 z-40 w-72 overflow-hidden rounded-lg border border-line bg-surface shadow-[0_16px_40px_-16px_rgba(24,24,27,0.3)]"
    >
      <div className="border-b border-line px-3 py-2 text-xs font-medium text-ink-3">
        {uploading > 0
          ? `Uploading ${uploading}`
          : processing > 0
            ? `Processing ${processing}`
            : "Uploads"}
      </div>
      <ul role="list" className="max-h-64 divide-y divide-line overflow-y-auto">
        {uploads.map((upload) => (
          <UploadRow
            key={upload.id}
            upload={upload}
            isOnline={isOnline}
            onDismiss={() => onDismiss(upload.id)}
          />
        ))}
      </ul>
    </section>
  );
}

function UploadRow({
  upload,
  isOnline,
  onDismiss,
}: {
  upload: UploadItem;
  isOnline: boolean;
  onDismiss: () => void;
}) {
  const { name, status } = upload;
  const paused = isPaused(upload, isOnline);
  const isTextHidden = status === "done" || (status === "uploading" && !paused);
  return (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <span className="shrink-0">
        {status === "done" ? (
          <CheckCircle2 className="size-4 text-success" />
        ) : status === "error" ? (
          <X className="size-4 text-danger" />
        ) : status === "later" ? (
          <Clock className="size-4 text-ink-4" />
        ) : paused ? (
          <CloudOff className="size-4 text-ink-4" />
        ) : (
          <Loader2 className="size-4 animate-spin text-ink-4" />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate text-sm text-ink">{name}</p>
        {status === "uploading" && (
          <span className="h-1 overflow-hidden rounded-full bg-surface-3">
            <span
              className="block h-full rounded-full bg-brand transition-[width] duration-200"
              style={{ width: `${Math.round(upload.progress * 100)}%` }}
            />
          </span>
        )}
        <p
          role="status"
          className={cn(
            "text-xs text-pretty break-words tabular-nums",
            status === "error" ? "text-danger" : "text-ink-3",
            isTextHidden && "sr-only",
          )}
        >
          <span className="sr-only">{name}: </span>
          {uploadText(upload, isOnline)}
        </p>
      </div>
      {status !== "uploading" && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss ${name}`}
          className="grid size-5 shrink-0 place-items-center rounded text-ink-4 outline-none hover:text-ink focus-visible:text-ink focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <X className="size-3.5" />
        </button>
      )}
    </li>
  );
}
